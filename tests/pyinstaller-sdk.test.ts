import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { PluginService, type PluginHostDependencies } from '../src/plugins/service.ts';
import { pluginRecord } from '../src/plugins/catalog.ts';
import { pyinstaller } from './fixtures/plugin-packages.ts';
import { newProject } from '../src/api/mock/factories.ts';
import { mockControl } from '../src/api/mock/control.ts';
import { newPyInstallerConfig } from '../plugins/pyinstaller/src/model.ts';
import { saveNativeFile } from '../src/utils/native-save.ts';
import type { AppendCommand, PluginPermission } from '../src/plugins/types.ts';
beforeEach(() => mockControl.configure({ mode: 'success', delay: 'instant', runOutcome: 'success', runSpeed: 'fast', next: null }));
function fixture(permissions = pyinstaller.manifest.permissions.map(p => p.name)) {
  const project = newProject('deploy', '构建'); project.variables.APP = 'MyApp'; project.environment_sets = [{ id: 'local', name: 'local', autoLoad: true, scope: 'local', values: { ROOT: 'D:/app' } }, { id: 'remote', name: 'remote', autoLoad: true, scope: 'remote', values: { SECRET: 'never_return' } }];
  const grant = { permissions, projects: [project.project_id], readPaths: [] }; const copied: string[] = [], written: string[] = [], commands: AppendCommand[] = [], settingsOpened: string[] = [];
  const deps: PluginHostDependencies = { projects: () => [project], selection: () => ({ projectId: project.project_id, flowId: project.flows[0].flow_id }), theme: () => ({}), notify() {}, openPanel() {}, openWindow: async () => {}, persist() {}, appendCommand: command => { commands.push(command); return { stepId: 'draft' }; },
    openSettings: pluginId => { settingsOpened.push(pluginId); }, pickPath: async () => 'C:/Python/python.exe', readText: async () => ({ path: 'build.cmd', contents: 'pyinstaller main.py' }), saveText: async text => { written.push(text); return 'build.cmd'; }, copyText: async text => { copied.push(text); } };
  const service = new PluginService([pluginRecord(pyinstaller, grant)], deps), pluginId = pyinstaller.manifest.id;
  const call = (command: string, args: Record<string, unknown> = {}) => service.invoke(pluginId, 'backend.call', { command, args });
  const config = newPyInstallerConfig(); config.python = 'C:/Python/python.exe'; config.inputs = ['main.py']; return { service, project, deps, call, config, copied, written, commands, settingsOpened, pluginId, grant };
}
test('opening permission settings is bound to the calling plugin and never grants capabilities', async () => {
  const f = fixture([]);
  await f.service.invoke(f.pluginId, 'ui.openSettings', { pluginId: 'test.unrelated-plugin', permissions: ['backend.pyinstaller.build'] });
  assert.deepEqual(f.settingsOpened, [f.pluginId]); assert.deepEqual(f.service.get(f.pluginId)!.grants, f.grant);
  await assert.rejects(f.call('pyinstaller.start', { config: f.config }), /未开放/);
  f.service.setEnabled(f.pluginId, false); await assert.rejects(f.service.invoke(f.pluginId, 'ui.openSettings'), /停用/);
});

test('file dialogs, export and clipboard use only declared UI methods and validate their arguments', async () => {
  const f = fixture(); assert.equal(await f.service.invoke(f.pluginId, 'ui.pickPath', { kind: 'file' }), f.config.python);
  assert.deepEqual(await f.service.invoke(f.pluginId, 'ui.readText'), { path: 'build.cmd', contents: 'pyinstaller main.py' });
  assert.equal(await f.service.invoke(f.pluginId, 'ui.saveText', { filename: 'build.cmd', text: 'pyinstaller main.py' }), 'build.cmd'); assert.equal(f.written.length, 1);
  await assert.rejects(f.service.invoke(f.pluginId, 'ui.saveText', { filename: '../build.cmd', text: 'x' }), /文件名/);
  await f.service.invoke(f.pluginId, 'ui.copyText', { text: 'hello' }); assert.deepEqual(f.copied, ['hello']);
  f.service.updateGrants(f.pluginId, { ...f.grant, permissions: [] }); await assert.rejects(f.service.invoke(f.pluginId, 'ui.pickPath', { kind: 'file' }), /未授权/);
});

test('an export awaiting file selection is abandoned when a plugin is revoked; a late path cannot be written', async () => {
  const f = fixture(); let choose!: (value: { path: string; ticket: string }) => void; const discarded: string[] = [];
  f.deps.saveText = (text, filename, signal) => saveNativeFile({ choose: () => new Promise(resolve => { choose = resolve; }), write: async () => { f.written.push(text); }, discard: async ticket => { discarded.push(ticket); } }, filename, new TextEncoder().encode(text), { signal });
  const saving = f.service.invoke(f.pluginId, 'ui.saveText', { filename: 'build.cmd', text: 'pyinstaller main.py' }); await Promise.resolve();
  f.service.updateGrants(f.pluginId, { ...f.grant, permissions: [] }); await assert.rejects(saving, /取消/); choose({ path: 'late.cmd', ticket: 'late' }); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(f.written.length, 0); assert.deepEqual(discarded, ['late']);
});

test('project variable values require a separate scoped grant; remote-only environment values stay out', async () => {
  const f = fixture(['workspace.read']); await assert.rejects(f.service.invoke(f.pluginId, 'workspace.variables', { projectId: f.project.project_id }), /未授权/);
  f.service.updateGrants(f.pluginId, { ...f.grant, permissions: ['workspace.variables'] });
  const result = await f.service.invoke(f.pluginId, 'workspace.variables', { projectId: f.project.project_id }) as { project: Record<string, string>; environment: Record<string, string> };
  assert.equal(result.project.APP, 'MyApp'); assert.deepEqual(result.environment, { ROOT: 'D:/app' }); assert.ok(!JSON.stringify(result).includes('never_return'));
  await assert.rejects(f.service.invoke(f.pluginId, 'workspace.variables', { projectId: 'other' }), /授权范围/);
});

test('all PyInstaller execution and interpreter inspection methods are retired',async()=>{
 const f=fixture();for(const command of ['pyinstaller.inspect','pyinstaller.checkPaths','pyinstaller.start','pyinstaller.status','pyinstaller.cancel'])await assert.rejects(f.call(command),/未开放/);
 assert.ok(!pyinstaller.manifest.permissions.some(p=>p.name.startsWith('backend.')));
});
