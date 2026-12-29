import { PluginService, type PluginHostDependencies } from '../../src/plugins/service';
import { pluginRecord } from '../../src/plugins/catalog';
import { pyinstaller } from './plugin-packages';
import { mockControl } from '../../src/api/mock/control';
import { newProject } from '../../src/api/mock/factories';
import type { AppendCommand, PluginPermission, PluginPackage } from '../../src/plugins/types';
import {selectLanguage,getLanguageSnapshot} from '../../src/i18n';
export { createFrameDocument } from '../../src/plugins/frame-document';
export { pyinstaller } from './plugin-packages';
export { OPTIONS, OPTION_GROUPS } from '../../plugins/pyinstaller/src/options';
export function host(permissions: PluginPermission[] = pyinstaller.manifest.permissions.map(p => p.name), pack: PluginPackage = pyinstaller, extra:Partial<PluginHostDependencies> = {}) {
  selectLanguage('zh-CN');
  mockControl.configure({ mode: 'success', delay: 'instant', next: null, runOutcome: 'success', runSpeed: 'fast' });
  const project = newProject('deploy', '构建项目'); project.variables.APP = 'ProjectApp';
  const copied: string[] = [], exported: { text: string; filename: string }[] = [], added: AppendCommand[] = [], settingsOpened: string[] = [];
  let chosen = 'C:/Python/python.exe'; let textFile = { path: 'D:/app/build.cmd', contents: 'pyinstaller main.py' }; const chosenKinds: string[] = [];
  const service = new PluginService([pluginRecord(pack, { permissions, projects: [project.project_id], readPaths: [] })], {
    projects: () => [project], selection: () => ({ projectId: project.project_id, flowId: project.flows[0].flow_id }), theme: () => ({ '--page': '#20232b', '--surface': '#262b34', '--text': '#e3eaf3', 'color-scheme': 'dark' }),locale:getLanguageSnapshot,
    notify() {}, openPanel() {}, openWindow: async () => {}, openSettings: pluginId => { settingsOpened.push(pluginId); }, persist() {}, appendCommand: command => { added.push(command); return { stepId: 'draft' }; },
    pickPath: async kind => { chosenKinds.push(kind); return chosen; }, readText: async () => textFile,
    saveText: async (text, filename) => { exported.push({ text, filename }); return filename; }, copyText: async text => { copied.push(text); },
    ...extra,
  });
  return { service, copied, exported, added, chosenKinds, settingsOpened, choosePath: (path: string) => { chosen = path; }, commandFile: (text: string) => { textFile = { ...textFile, contents: text }; }, outcome: (outcome: 'success' | 'failure') => mockControl.configure({ runOutcome: outcome }) };
}
