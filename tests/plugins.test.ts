import { workspaceProbe } from './fixtures/workspace-probe.ts';
import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { MessageChannel } from 'node:worker_threads';
import { connect, PortMessenger } from 'penpal';
import { newProject } from '../src/api/mock/factories.ts';
import { mockControl } from '../src/api/mock/control.ts';
import { storageProbe, pyinstaller, legacyPackage } from './fixtures/plugin-packages.ts';
import { parsePluginPackage, serializePluginPackage } from '../src/plugins/manifest.ts';
import { pluginRecord } from '../src/plugins/catalog.ts';
import { PluginService, pluginState, type PluginHostDependencies } from '../src/plugins/service.ts';
import { assertReadPath, normalizeGrant } from '../src/plugins/permissions.ts';
import type { AppendCommand, PluginPermission } from '../src/plugins/types.ts';
beforeEach(() => { mockControl.configure({ mode: 'success', delay: 'instant', next: null }); mockControl.clearCalls(); });
function fixture(permissions: PluginPermission[] = workspaceProbe.manifest.permissions.map(p => p.name)) {
  const project = newProject('deploy', '授权项目'); project.variables.password = 'PRIVATE_VARIABLE'; project.ssh_bindings[0].config.auth = { type: 'PrivateKey', value: 'PRIVATE_KEY_PATH' };
  const other = newProject('blank', '其他项目'); const plugin = pluginRecord(workspaceProbe, { permissions, projects: [project.project_id], readPaths: ['C:/workspace', '/home/user/project'] });
  const writes: AppendCommand[] = [], closed: string[] = []; let persisted = 0;
  const deps: PluginHostDependencies = { projects: () => [project, other], selection: () => ({ projectId: project.project_id, flowId: project.flows[0].flow_id }), theme: () => ({ '--page': '#20232b' }),
    appendCommand: input => { writes.push(input); return { stepId: 'new-step' }; }, notify: () => {}, openPanel: () => {}, openWindow: async () => {}, closeSession: session => { closed.push(session.id); }, persist: () => { persisted++; } };
  const service = new PluginService([plugin], deps); return { service, project, other, writes, closed, deps, plugin, persisted: () => persisted };
}
test('plugin package round trips preserve executable UI and all explicit contribution references', () => {
  for (const pack of [workspaceProbe, storageProbe, pyinstaller]) assert.deepEqual(parsePluginPackage(serializePluginPackage(pack)), pack);
  assert.ok(pyinstaller.views[0].js.length); assert.ok(storageProbe.views[0].js.includes('storage.set'));
  const legacy = legacyPackage({ name: 'PyInstaller', version: '1.0.0', kind: 'pyinstaller' }); assert.ok(legacy.views[0].js.includes('--icon')); assert.ok(legacy.views[0].html.includes('id="icon"'));
});
test('incompatible and malformed manifests cannot register UI or unknown permissions', () => {
  const value = structuredClone(storageProbe); value.manifest.apiVersion = 2; assert.throws(() => parsePluginPackage(value), /不兼容/);
  value.manifest.apiVersion = 1; value.manifest.contributes.project[0].view = 'missing'; assert.throws(() => parsePluginPackage(value), /不存在/);
  value.manifest.contributes.project[0].view = 'main'; value.manifest.permissions = []; assert.throws(() => parsePluginPackage(value), /需要声明/);
  for (const name of ['constructor', 'toString', '__proto__']) { const pack = structuredClone(storageProbe); pack.manifest.id = name; assert.throws(() => parsePluginPackage(pack), /标识/); }
  assert.throws(() => parsePluginPackage('{'), /JSON/); assert.throws(() => parsePluginPackage(' '.repeat(1024 * 1024 + 1)), /1 MiB/);
  const unknown = JSON.parse(serializePluginPackage(storageProbe)); unknown.manifest.permissions.push('shell.execute'); assert.throws(() => parsePluginPackage(unknown), /不支持/);
  assert.throws(() => legacyPackage({ name: 'bad', version: '1.0.0', kind: 'unsupported' }), /有效/);
  assert.throws(() => legacyPackage({ name: 'bad', version: '1.0.0', kind: 'command' }), /command/);
});
test('installed code cannot opt itself into the trusted React runtime', () => {
  const f = fixture(); f.service.install(storageProbe, { permissions: [], projects: [], readPaths: [] }, 'builtin'); assert.equal(f.service.get(storageProbe.manifest.id)!.source, 'local');
  f.service.install(pyinstaller, { permissions: [], projects: [], readPaths: [] }); assert.equal(f.service.get(pyinstaller.manifest.id)!.source, 'local');
  f.service.install(pyinstaller, { permissions: [], projects: [], readPaths: [] }, 'builtin'); assert.equal(f.service.get(pyinstaller.manifest.id)!.source, 'local');
});
test('grants reject undeclared capabilities and relative file scopes', () => {
  assert.throws(() => normalizeGrant(storageProbe, { permissions: ['backend.connection'], projects: '*', readPaths: [] }), /未声明/);
  assert.throws(() => normalizeGrant(storageProbe, { permissions: [], projects: '*', readPaths: ['./relative'] }), /绝对目录/);
  assert.deepEqual(normalizeGrant(storageProbe, { permissions: ['storage', 'storage'], projects: ['one', 'one'], readPaths: [] }), { permissions: ['storage'], projects: ['one'], readPaths: [] });
});
test('path scopes honor directory boundaries and normalize traversal and Windows case', () => {
  const f = fixture(); assert.doesNotThrow(() => assertReadPath(f.plugin, 'c:\\WORKSPACE\\src\\README.md')); assert.doesNotThrow(() => assertReadPath(f.plugin, '/home/user/project/file'));
  for (const path of ['C:/workspace-private/file', 'C:/workspace/../secrets/file', '/home/user/project/../../secrets', 'relative.txt', 'C:/workspace/file\0']) assert.throws(() => assertReadPath(f.plugin, path), /目录/);
});
test('project reads return scoped summaries without credentials, scripts or variable values', async () => {
  const f = fixture(['workspace.read']); const result = await f.service.invoke(workspaceProbe.manifest.id, 'workspace.listProjects') as { id: string }[];
  assert.deepEqual(result.map(p => p.id), [f.project.project_id]); const text = JSON.stringify(result);
  assert.ok(!text.includes('PRIVATE_')); assert.ok(!text.includes('cargo build')); assert.ok(!text.includes('root_dir'));
  f.service.updateGrants(workspaceProbe.manifest.id, { permissions: [], projects: [], readPaths: [] }); await assert.rejects(f.service.invoke(workspaceProbe.manifest.id, 'workspace.listProjects'), /未授权/);
});
test('append command obeys project scope and failure/retry never duplicates draft changes', async () => {
  const f = fixture(); const pack = structuredClone(workspaceProbe); pack.manifest.permissions.push({ name: 'workspace.write', reason: '' });
  f.service.install(pack, { permissions: ['workspace.write'], projects: [f.project.project_id], readPaths: [] });
  const args = { projectId: f.project.project_id, flowId: f.project.flows[0].flow_id, name: 'Build', command: 'cargo build' };
  await assert.rejects(f.service.invoke(pack.manifest.id, 'workspace.appendCommand', { ...args, projectId: f.other.project_id }), /授权范围/);
  mockControl.configure({ next: { operation: 'pluginUse', outcome: 'failure' } }); await assert.rejects(f.service.invoke(pack.manifest.id, 'workspace.appendCommand', args)); assert.equal(f.writes.length, 0);
  assert.deepEqual(await f.service.invoke(pack.manifest.id, 'workspace.appendCommand', args), { stepId: 'new-step' }); assert.equal(f.writes.length, 1);
});
test('revoking a permission during an in-flight call prevents the eventual draft mutation', async () => {
  const f = fixture(); const pack = structuredClone(workspaceProbe); pack.manifest.permissions.push({ name: 'workspace.write', reason: '' });
  f.service.install(pack, { permissions: ['workspace.write'], projects: '*', readPaths: [] }); mockControl.configure({ delay: 'normal' });
  const call = f.service.invoke(pack.manifest.id, 'workspace.appendCommand', { projectId: f.project.project_id, flowId: f.project.flows[0].flow_id, name: 'Build', command: 'echo test' });
  f.service.updateGrants(pack.manifest.id, { permissions: [], projects: '*', readPaths: [] }); await assert.rejects(call, /未授权|已改变/); assert.equal(f.writes.length, 0);
});
test('storage is private per plugin, returns clones and rejects dangerous keys and excessive data', async () => {
  const f = fixture(); f.service.install(storageProbe, { permissions: ['storage'], projects: [], readPaths: [] });
  const other = structuredClone(storageProbe); other.manifest.id = 'example.other'; f.service.install(other, { permissions: ['storage'], projects: [], readPaths: [] });
  await f.service.invoke(storageProbe.manifest.id, 'storage.set', { key: 'note', value: { text: 'private' } });
  const value = await f.service.invoke(storageProbe.manifest.id, 'storage.get', { key: 'note' }) as { text: string }; value.text = 'changed'; assert.deepEqual(await f.service.invoke(storageProbe.manifest.id, 'storage.get', { key: 'note' }), { text: 'private' });
  assert.equal(await f.service.invoke(other.manifest.id, 'storage.get', { key: 'note' }), null);
  await assert.rejects(f.service.invoke(storageProbe.manifest.id, 'storage.set', { key: '__proto__', value: {} }), /存储键/);
  await assert.rejects(f.service.invoke(storageProbe.manifest.id, 'storage.set', { key: 'large', value: 'x'.repeat(71_000) }), /过大/);
  await f.service.invoke(storageProbe.manifest.id, 'storage.remove', { key: 'note' }); assert.equal(await f.service.invoke(storageProbe.manifest.id, 'storage.get', { key: 'note' }), null);
});
test('plugin backend methods remain unavailable regardless of grants or supplied arguments',async()=>{
 const f=fixture();for(const command of ['servers.testConnection','interpreters.probe','files.readText','pyinstaller.start','shell.execute'])await assert.rejects(f.service.invoke(workspaceProbe.manifest.id,'backend.call',{command,args:{}}),/未开放/);
 assert.equal(mockControl.getSnapshot().calls.length,0);
 const pack=structuredClone(storageProbe) as any;pack.manifest.permissions.push({name:'backend.connection',reason:''});assert.throws(()=>parsePluginPackage(pack),/不支持/);
});

test('stale clients never revive after disable/re-enable and old sessions close on removal', async () => {
  const f = fixture(); const client = f.service.createClient(workspaceProbe.manifest.id); const session = f.service.createSession(workspaceProbe.manifest.id, 'main');
  f.service.setEnabled(workspaceProbe.manifest.id, false); await assert.rejects(client.call('context.get'), /停用/); assert.deepEqual(f.closed, [session.id]);
  f.service.setEnabled(workspaceProbe.manifest.id, true); await assert.rejects(client.call('context.get'), /已改变/); assert.ok(await f.service.createClient(workspaceProbe.manifest.id).call('context.get'));
  f.service.remove(workspaceProbe.manifest.id); await assert.rejects(f.service.invoke(workspaceProbe.manifest.id, 'context.get'), /移除/);
});
test('windows enforce permission, session count and revoke-to-close behavior', () => {
  const f = fixture(['workspace.read']); assert.throws(() => f.service.createSession(workspaceProbe.manifest.id, 'main'), /未授权/); f.service.updateGrants(workspaceProbe.manifest.id, { ...f.plugin.grants, permissions: ['ui.window'] });
  for (let n = 0; n < 8; n++) f.service.createSession(workspaceProbe.manifest.id, 'main'); assert.throws(() => f.service.createSession(workspaceProbe.manifest.id, 'main'), /8/);
  f.service.updateGrants(workspaceProbe.manifest.id, { ...f.plugin.grants, permissions: [] }); assert.equal(f.service.getSnapshot().sessions.length, 0); assert.equal(f.closed.length, 8);
});
test('upgrading preserves private data and requires explicit grants for newly declared methods', async () => {
  const f = fixture(); f.service.install(storageProbe, { permissions: ['storage'], projects: [], readPaths: [] }); await f.service.invoke(storageProbe.manifest.id, 'storage.set', { key: 'note', value: 'keep' });
  const pack = structuredClone(storageProbe); pack.manifest.version = '1.1.0'; pack.manifest.permissions.push({ name: 'workspace.write', reason: 'New feature' }); f.service.install(pack, { permissions: ['storage'], projects: [], readPaths: [] });
  assert.equal(await f.service.invoke(storageProbe.manifest.id, 'storage.get', { key: 'note' }), 'keep'); await assert.rejects(f.service.invoke(storageProbe.manifest.id, 'workspace.appendCommand', {}), /未授权/); assert.ok(f.persisted() > 0);
});
test('plugin errors and bounded logs can be recovered independently of the workspace', () => {
  const f = fixture(); f.service.reportError(workspaceProbe.manifest.id, 'view failed'); assert.equal(pluginState(f.service.get(workspaceProbe.manifest.id)!, f.service.getSnapshot().errors), 'error');
  f.service.restart(workspaceProbe.manifest.id); assert.equal(pluginState(f.service.get(workspaceProbe.manifest.id)!, f.service.getSnapshot().errors), 'active');
  for (let n = 0; n < 180; n++) f.service.log(workspaceProbe.manifest.id, 'call', 'success', 'x'.repeat(1000)); assert.equal(f.service.getSnapshot().logs.length, 160); assert.equal(f.service.getSnapshot().logs[0].message.length, 500);
  f.service.clearLogs(workspaceProbe.manifest.id); assert.equal(f.service.getSnapshot().logs.length, 0);
});
test('Penpal communicates over a dedicated MessagePort and preserves permission errors', async () => {
  const { port1, port2 } = new MessageChannel(); const f = fixture(['workspace.read']);
  const parent = connect({ messenger: new PortMessenger({ port: port1 }), methods: { call: (method: string, args?: unknown) => f.service.invoke(workspaceProbe.manifest.id, method, args) }, timeout: 1000 });
  const child = connect<{ call(method: string, args?: unknown): Promise<unknown> }>({ messenger: new PortMessenger({ port: port2 }), timeout: 1000 });
  try { const remote = await child.promise; assert.ok(Array.isArray(await remote.call('workspace.listProjects'))); await assert.rejects(remote.call('backend.call', { command: 'interpreters.probe' }), /未开放/); }
  finally { parent.destroy(); child.destroy(); port1.close(); port2.close(); }
});
