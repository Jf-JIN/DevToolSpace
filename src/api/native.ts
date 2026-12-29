import { Channel, invoke } from '@tauri-apps/api/core';
import { desktop } from './desktop.ts';
import { draftApi } from './drafts.ts';
import { flushCache, readCache, writeCacheLocal } from '../utils/cache.ts';
import type { mockApi } from './mock/index.ts';
import type { Bootstrap, ExecutionPlan, InterpreterProbeEntry, InterpreterProbeTarget, RunEvent, RunHistory, RunPreview, RunSelection, SshConfig, Workspace } from '../types/index';
import type { RunEventChannel } from '../types/mock';
import type { StorageChoice } from '../utils/storage-paths.ts';
import { abortable } from '../utils/abortable.ts';
function sshRequest<T>(command: string, args: Record<string,unknown>, signal?: AbortSignal): Promise<T> {
  const requestId = crypto.randomUUID();
  return abortable(() => invoke<T>(command, { ...args, requestId }), signal, () => { void invoke('ssh_cancel', { requestId }).catch(() => undefined); });
}
const workspaceKey = 'devtoolspace.ui-simulator.workspace.v2';
const channels = new Set<Channel<RunEvent>>();
const selectionValue = (selection: string[] | RunSelection): RunSelection => Array.isArray(selection) ? { kind: 'projects', projectIds: selection } : selection;
async function bootstrap(): Promise<Bootstrap> { const paths = await desktop.initialize(); const result = await invoke<Bootstrap>('backend_bootstrap'); writeCacheLocal(workspaceKey, JSON.stringify(result.workspace)); return { ...result, app_paths: paths }; }
function runChannel(listener: RunEventChannel) {
  const channel = new Channel<RunEvent>(); channels.add(channel);
  channel.onmessage = event => { listener.onmessage(event); if (event.type === 'Finished') channels.delete(channel); };
  return channel;
}
export const nativeApi: typeof mockApi = {
  ...draftApi,
  refreshInterpreters: (target: InterpreterProbeTarget, _platform: string) => invoke<InterpreterProbeEntry[]>('backend_probe_interpreters', { target }),
  storagePaths: () => desktop.initialize(), setStorage: (choice: StorageChoice) => desktop.setStorage(choice),
  clearLogs: () => invoke<void>('backend_cleanup', { remove: false }), clearHistory: () => invoke<void>('backend_cleanup', { remove: true }),
  loadWorkspace: bootstrap, reloadWorkspace: async () => { if (await nativeHasActiveWork()) throw new Error('请先结束运行再重新加载工作区. '); return bootstrap(); },
  saveWorkspace: async (workspace: Workspace) => { await flushCache(); const saved = await invoke<Workspace>('backend_save_workspace', { workspace }); writeCacheLocal(workspaceKey, JSON.stringify(saved)); return saved; },
  previewRun: (selection: string[] | RunSelection) => invoke<RunPreview>('backend_preview', { workspace: null, selection: selectionValue(selection), dirty: false }),
  previewDraft: (workspace: Workspace, selection: string[] | RunSelection, dirty: boolean) => invoke<RunPreview>('backend_preview', { workspace, selection: selectionValue(selection), dirty }),
  previewSnapshot: (snapshot: ExecutionPlan) => invoke<RunPreview>('backend_preview_snapshot', { snapshot }),
  startRun: async (previewId: string, confirmations: string[], listener: RunEventChannel) => { const channel = runChannel(listener); try { return await invoke<string>('backend_start', { previewId, confirmations, onEvent: channel }); } catch (error) { channels.delete(channel); throw error; } },
  cancelRun: (runId: string, scope?: { projectId: string; flowId?: string }) => invoke<void>('backend_cancel', { runId, projectId: scope?.projectId ?? null, flowId: scope?.flowId ?? null }),
  sendInput: (runId: string, taskId: string, line: string | null, hidden = false) => invoke<void>('backend_input', { runId, taskId, line, hidden }),
  history: (runId: string) => invoke<RunHistory>('backend_history', { runId }), histories: () => invoke('backend_histories'),
  deleteHistory: (runId: string) => invoke<void>('backend_delete_history', { runId }),
  validateImport: (text: string) => invoke<Workspace>('backend_validate_import', { text }),
  probeHost: (host: string, port: number, signal?: AbortSignal) => sshRequest<string>('ssh_probe', { host, port }, signal), testBinding: (config: SshConfig, signal?: AbortSignal) => sshRequest<void>('ssh_test', { config }, signal),
  setSshPassword: (config: SshConfig, password: string) => invoke<void>('ssh_set_password', { config, password }), sshPasswordStatus: (config: SshConfig) => invoke<boolean>('ssh_password_status', { config }),
  pickPath: (kind: 'file' | 'directory', initialPath?: string) => desktop.pickPath(kind, initialPath), readText: () => desktop.readText(), saveText: desktop.saveText, saveFile: desktop.saveFile, readScript: desktop.readScript,
  closeWindow: async () => {
    await flushCache();
    try { await invoke<void>('remember_main_window_size'); }
    catch (error) { console.warn('无法保存窗口大小和位置', error); }
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().destroy();
  },
  previousWorkspace: async () => { const old = readCache('devtoolspace.ui-simulator.workspace.v1'); if (!old) throw new Error('没有找到上一版缓存配置. '); return invoke<Workspace>('backend_validate_import', { text: old }); },
  restoreDemo: async () => { throw new Error('桌面版通过导入配置恢复工作区. '); },
};
export const nativeHasActiveWork = () => invoke<boolean>('backend_busy');
