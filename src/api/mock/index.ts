import type { Bootstrap, ExecutionPlan, RunPreview, RunSelection, SshConfig, TemplateDraft, WorkProject, Workspace } from '../../types/index';
import type { RunEventChannel } from '../../types/mock';
import { previewId as id } from '../../utils/id.ts';
import { mockRequest } from './control.ts';
import { copyStepTo, type CopyStepOptions } from '../../utils/ui-model.ts';
import { duplicateProject, fingerprintFor, newBinding, newFlow, newStep } from './factories.ts';
import { readHistories, readPreviousWorkspace, readWorkspace, restoreDemoData, saveWorkspace, summarize, clearHistoryData, deleteHistoryData } from './data.ts';
import { deleteFinishedHistory } from './runner.ts';
import { buildPreviewPlan, validateWorkspace } from './plan.ts';
import { activeRunIds, activeRunId, cancelSimulation, getHistory, inputSimulation, setRunConcurrency, startSimulation, clearFinishedHistory } from './runner.ts';
import { desktop } from '../desktop.ts';
import type { SaveOptions } from '../../utils/native-save.ts';
import { flushCache } from '../../utils/cache.ts';
import type { StorageChoice } from '../../utils/storage-paths';
import type { InterpreterProbeTarget } from '../../types/index';
import { refreshedInterpreterProbe } from './interpreters.ts';
import { importPlugin, importPlugins, importTemplates, listPlugins, listTemplates, projectFromTemplate, removePlugins, removeTemplates, saveTemplate, templatePackages, updatePlugin } from './catalog.ts';

const previews = new Map<string, RunPreview>();
function name(value: string) { if (!value.trim() || value.length > 64) throw new Error('名称应为 1–64 个字符. '); return value.trim(); }
function connection(config: SshConfig) {
  if (!config.host.trim() || /[\s/\\]/.test(config.host)) throw new Error('请填写有效的主机地址, 不包含协议、空白或路径. ');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('SSH 端口应在 1–65535 之间. ');
  if (!config.username.trim()) throw new Error('请填写登录用户名. ');
  if ((config.auth.type === 'PrivateKeyFile' || config.auth.type === 'PasswordEnv') && !config.auth.value.trim()) throw new Error('请填写私钥路径或密码环境变量名称. ');
  if (config.auth.type === 'Password' && !hasPassword(config)) throw new Error('请先输入密码. 密码仅保留在本次会话. ');
  if (!config.host_key_sha256.startsWith('SHA256:')) throw new Error('请先获取并核实服务器指纹. ');
}
async function bootstrap(): Promise<Bootstrap> {
  const paths = await desktop.initialize();
  const data = { workspace: readWorkspace(), data_dir: paths.configDir, app_paths: paths, histories: readHistories().map(summarize), warnings: [], active_run_id: activeRunId(), active_run_ids: activeRunIds(),
    shells: [
      { kind: 'PowerShell7', executable: 'pwsh.exe(示例)' },
      { kind: 'WindowsPowerShell', executable: 'powershell.exe(示例)' },
      { kind: 'Cmd', executable: 'cmd.exe(示例)' },
      { kind: 'Bash', executable: '/bin/bash(示例)' }, { kind: 'Sh', executable: '/bin/sh(示例)' },
  ] } satisfies Bootstrap;
  await flushCache(); return data;
}
/** Workflow operations stay local simulations. Native persistence and window lifecycle live in desktop.ts. */
export const mockApi = {
  refreshInterpreters: (target: InterpreterProbeTarget, localPlatform: string) => mockRequest('interpreters', () => refreshedInterpreterProbe(target, localPlatform)),
  storagePaths: () => desktop.initialize(),
  setStorage: (choice: StorageChoice) => desktop.setStorage(choice),
  clearLogs: () => mockRequest('cleanup', async () => { if (activeRunId()) throw new Error('请先结束当前运行'); clearHistoryData(); clearFinishedHistory(); await flushCache(); }),
  clearHistory: () => mockRequest('cleanup', async () => { if (activeRunId()) throw new Error('请先结束当前运行'); clearHistoryData(true); clearFinishedHistory(true); await flushCache(); }),
  loadWorkspace: () => mockRequest('load', bootstrap),
  reloadWorkspace: () => mockRequest('load', () => { if (activeRunId()) throw new Error('演示运行期间不能重新加载工作区. '); return bootstrap(); }),
  saveWorkspace: (workspace: Workspace) => mockRequest('save', async () => { const saved = await saveWorkspace(workspace); setRunConcurrency(saved.settings.max_concurrent); previews.clear(); return saved; }),
  createProject: (template: string, value: string) => mockRequest('project', () => projectFromTemplate(template, name(value))),
  createFlow: (value: string) => mockRequest('flow', () => newFlow(name(value))),
  createStep: (value: string) => mockRequest('step', () => newStep(name(value))),
  createBinding: (value: string, environment: string) => mockRequest('binding', () => newBinding(name(value), environment)),
  duplicateProject: (project: WorkProject) => mockRequest('duplicate', () => duplicateProject(project)),
  copyStepTo: (workspace: Workspace, projectId: string, stepId: string, options: CopyStepOptions) => mockRequest('duplicate', () => { const next = structuredClone(workspace); const step = copyStepTo(next, projectId, stepId, options); return { workspace: next, step }; }),
  templates: () => mockRequest('templates', listTemplates),
  saveTemplate: (draft: TemplateDraft, templateId?: string) => mockRequest('templateEdit', () => saveTemplate(draft, templateId)),
  removeTemplates: (ids: string[]) => mockRequest('templateEdit', () => removeTemplates(ids)),
  importTemplates: (text: string) => mockRequest('templateEdit', () => importTemplates(text)),
  templatePackages: (ids: string[]) => mockRequest('templates', () => templatePackages(ids)),
  plugins: () => mockRequest('plugins', listPlugins),
  importPlugin: (text: string) => mockRequest('pluginEdit', () => importPlugin(text)),
  importPlugins: (text: string) => mockRequest('pluginEdit', () => importPlugins(text)),
  updatePlugin: (pluginId: string, enabled: boolean) => mockRequest('pluginEdit', () => updatePlugin(pluginId, enabled)),
  removePlugins: (ids: string[]) => mockRequest('pluginEdit', () => removePlugins(ids)),
  pluginCommand: (pluginId: string, values: { entry: string; name: string; onefile: boolean; windowed: boolean; icon: string }) => mockRequest('pluginUse', () => {
    const plugin = listPlugins().find(item => item.id === pluginId); if (!plugin?.enabled) throw new Error('插件未启用或已移除. ');
    if (plugin.kind === 'command') return plugin.command!;
    if (!values.entry.trim() || !values.name.trim()) throw new Error('请填写入口脚本与程序名称. ');
    const quote = (value: string) => "'" + value.replace(/'/g, "''") + "'";
    return ['pyinstaller', values.onefile ? '--onefile' : '--onedir', values.windowed ? '--windowed' : '--console', '--name', quote(values.name.trim()), values.icon.trim() ? '--icon ' + quote(values.icon.trim()) : '', quote(values.entry.trim())].filter(Boolean).join(' ');
  }),
  previewRun: (selection: string[] | RunSelection) => mockRequest('preview', () => {
    const workspace = readWorkspace(); const plan = buildPreviewPlan(workspace, selection);
    const preview: RunPreview = { preview_id: id(), revision: workspace.revision, plan, selection: Array.isArray(selection) ? { kind: 'projects', projectIds: selection } : selection,
      required_confirmations: [...new Set(plan.projects.filter(project => workspace.settings.environments.some(environment => environment.name === project.environment && environment.protected)).map(project => project.environment))] };
    previews.clear(); previews.set(preview.preview_id, preview); return structuredClone(preview);
  }),
  previewDraft: (draft: Workspace, selection: string[] | RunSelection, dirty: boolean) => mockRequest('preview', () => {
    const workspace = structuredClone(draft); const plan = buildPreviewPlan(workspace, selection);
    const preview: RunPreview = { preview_id: id(), revision: readWorkspace().revision, plan, draft: dirty, concurrency: workspace.settings.max_concurrent, selection: Array.isArray(selection) ? { kind: 'projects', projectIds: selection } : selection,
      required_confirmations: [...new Set(plan.projects.filter(project => workspace.settings.environments.some(env => env.name === project.environment && env.protected)).map(project => project.environment))] };
    previews.clear(); previews.set(preview.preview_id, preview); return structuredClone(preview);
  }),
  previewSnapshot: (snapshot: ExecutionPlan) => mockRequest('preview', () => {
    const plan = structuredClone(snapshot); const taskIds = new Map(Object.keys(plan.units).map(task => [task, id()]));
    plan.units = Object.fromEntries(Object.values(plan.units).map(unit => { const taskId = taskIds.get(unit.unit_id)!; return [taskId, { ...unit, unit_id: taskId, unit_state: 'Pending' as const, result: null }]; }));
    Object.keys(plan.work_to_task).forEach(step => { plan.work_to_task[step] = taskIds.get(plan.work_to_task[step])!; });
    const workspace = readWorkspace();
    const preview: RunPreview = { preview_id: id(), revision: workspace.revision, plan, replay: true,
      required_confirmations: [...new Set(plan.projects.filter(project => !workspace.settings.environments.some(env => env.name === project.environment && !env.protected)).map(project => project.environment))] };
    previews.clear(); previews.set(preview.preview_id, preview); return structuredClone(preview);
  }),
  startRun: (previewId: string, confirmations: string[], channel: RunEventChannel) => mockRequest('start', () => {
    const preview = previews.get(previewId);
    if (!preview || preview.revision !== readWorkspace().revision) throw new Error('配置已变化, 请重新打开执行预览. ');
    if (preview.required_confirmations.some(environment => !confirmations.includes(environment))) throw new Error('请输入完整的受保护环境名称确认. ');
    setRunConcurrency(readWorkspace().settings.max_concurrent);
    const runId = startSimulation(preview, channel); previews.delete(previewId); return runId;
  }),
  cancelRun: (runId: string, scope?: { projectId: string; flowId?: string }) => mockRequest('cancel', () => cancelSimulation(runId, scope)),
  sendInput: (runId: string, taskId: string, line: string | null, hidden = false) => mockRequest('input', () => inputSimulation(runId, taskId, line, hidden)),
  history: (runId: string) => mockRequest('history', () => getHistory(runId)),
  histories: () => mockRequest('history', () => readHistories().map(summarize)),
  deleteHistory: (runId: string) => mockRequest('cleanup', async () => { if (activeRunIds().includes(runId)) throw new Error('该记录仍在执行, 暂不能删除'); deleteHistoryData(runId); deleteFinishedHistory(runId); await flushCache(); }),
  validateImport: (text: string) => mockRequest('import', () => {
    if (text.length > 8 * 1024 * 1024) throw new Error('导入文件超过 8 MiB. ');
    let workspace: Workspace;
    try { workspace = JSON.parse(text) as Workspace; } catch { throw new Error('文件不是有效的 JSON, 请检查格式后重试. '); }
    if (!workspace || typeof workspace !== 'object') throw new Error('配置内容应为一个 JSON 对象. ');
    validateWorkspace(workspace); return structuredClone(workspace);
  }),
  probeHost: (host: string, port: number, signal?: AbortSignal) => abortable(() => mockRequest('fingerprint', () => {
    if (!host.trim() || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('请先填写主机地址和有效端口. ');
    return fingerprintFor(host, port);
  }), signal),
  testBinding: (config: SshConfig, signal?: AbortSignal) => abortable(() => mockRequest('connection', () => connection(config)), signal),
  setSshPassword: async (config: SshConfig, password: string) => setPassword(config, password), sshPasswordStatus: async (config: SshConfig) => hasPassword(config),
  pickPath: (kind: 'file' | 'directory', initialPath?: string) => desktop.pickPath(kind, initialPath),
  readText: () => desktop.readText(),
  saveText: (contents: string, suggestedName: string, options?: SaveOptions) => desktop.saveText(contents, suggestedName, options),
  saveFile: (contents: Uint8Array, suggestedName: string, mime: string, options?: SaveOptions) => desktop.saveFile(contents, suggestedName, mime, options),
  readScript: (path: string, baseDir: string | null) => desktop.readScript(path, baseDir),
  closeWindow: () => mockRequest('close', () => undefined),
  previousWorkspace: () => mockRequest('import', readPreviousWorkspace),
  restoreDemo: (empty = false) => mockRequest('load', () => { if (activeRunId()) throw new Error('请先结束当前演示运行. '); restoreDemoData(empty); previews.clear(); return bootstrap(); }),
};
import { abortable } from '../../utils/abortable.ts';
import { hasPassword, setPassword } from './ssh-passwords.ts';
