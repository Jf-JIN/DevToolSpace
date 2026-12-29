import type { WorkProject } from '../types/index';
import { previewId as id } from '../utils/id.ts';
import { mockRequest } from '../api/mock/control.ts';
import { pluginRecord } from './catalog.ts';
import { parsePluginPackage } from './manifest.ts';
import { assertPluginPermission, assertProjectScope, normalizeGrant, PluginPermissionError } from './permissions.ts';
import { type AppendCommand, type InstalledPlugin, type PluginContext, type PluginGrant, type PluginLog, type PluginMethod, type PluginPackage, type PluginPermission, type PluginSession, type PluginSnapshot } from './types.ts';
import type {PluginLocale} from '../plugin-sdk/types.ts';

export type PluginHostDependencies = {
  projects(): WorkProject[]; selection(): { projectId: string | null; flowId: string | null }; theme(): Record<string, string>;
  locale?():PluginLocale;
  appendCommand(input: AppendCommand): { stepId: string }; notify(message: string): void;
  openPanel(pluginId: string, viewId: string): void; openWindow(pluginId: string, viewId: string): Promise<void>;
  openSettings?(pluginId: string): void;
  closeSession?(session: PluginSession): void; persist(plugins: InstalledPlugin[]): void;
  pickPath?(kind: 'file' | 'directory', initialPath?: string): Promise<string | null>; readText?(): Promise<{ path: string; contents: string } | null>;
  saveText?(text: string, filename: string, signal: AbortSignal): Promise<string | null>; copyText?(text: string): Promise<void>;
  secrets?: { get(pluginId: string, key: string): Promise<string | null>; set(pluginId: string, key: string, value: string): Promise<void>; remove(pluginId: string, key: string): Promise<void> };
};
const permissionForMethod: Partial<Record<PluginMethod, PluginPermission>> = {
  'ui.openWindow': 'ui.window', 'workspace.listProjects': 'workspace.read', 'workspace.appendCommand': 'workspace.write',
  'storage.get': 'storage', 'storage.set': 'storage', 'storage.remove': 'storage',
  'secrets.get': 'storage.secrets', 'secrets.set': 'storage.secrets', 'secrets.remove': 'storage.secrets',
  'ui.pickPath': 'ui.dialogs', 'ui.readText': 'ui.dialogs', 'ui.saveText': 'ui.dialogs', 'ui.copyText': 'ui.clipboard', 'workspace.variables': 'workspace.variables',
};
const methods = new Set<PluginMethod>(['context.get', 'ui.notify', 'ui.openPanel', 'ui.openWindow', 'ui.openSettings', 'ui.pickPath', 'ui.readText', 'ui.saveText', 'ui.copyText', 'workspace.listProjects', 'workspace.variables', 'workspace.appendCommand', 'storage.get', 'storage.set', 'storage.remove', 'secrets.get', 'secrets.set', 'secrets.remove']);
function argsObject(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || JSON.stringify(value).length > 70_000) throw new Error('请求参数格式不正确或内容过大. '); return value as Record<string, unknown>;
}
function string(value: unknown, label: string, limit = 100) { if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > limit) throw new Error(`${label}不能为空, 最多 ${limit} 个字符. `); return value; }
function storageKey(value: unknown) { const result = string(value, '存储键', 80); if (!/^[\w.-]+$/.test(result) || ['__proto__', 'constructor', 'prototype'].includes(result)) throw new Error('无效的存储键. '); return result; }
export function pluginState(plugin: InstalledPlugin, errors: Record<string, string>) {
  return !plugin.enabled ? 'disabled' : errors[plugin.pack.manifest.id] ? 'error' : plugin.pack.manifest.permissions.some(p => !plugin.grants.permissions.includes(p.name)) ? 'limited' : 'active';
}
export class PluginService {
  private snapshot: PluginSnapshot;
  private listeners = new Set<() => void>();
  private epochs = new Map<string, number>();
  private dialogs = new Map<string, AbortController>();
  private deps: PluginHostDependencies;
  constructor(plugins: InstalledPlugin[], deps: PluginHostDependencies) { this.deps = deps; this.snapshot = { plugins: structuredClone(plugins), logs: [], sessions: [], errors: {}, revision: 0 }; }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<PluginSnapshot>) { this.snapshot = { ...this.snapshot, ...patch, revision: this.snapshot.revision + 1 }; this.listeners.forEach(fn => fn()); }
  private save(plugins: InstalledPlugin[]) { this.deps.persist(plugins); this.publish({ plugins }); }
  get(pluginId: string) { return this.snapshot.plugins.find(p => p.pack.manifest.id === pluginId); }
  generation(pluginId: string) { return this.epochs.get(pluginId) ?? 0; }
  private invalidate(pluginId: string) { this.epochs.set(pluginId, this.generation(pluginId) + 1); this.dialogs.get(pluginId)?.abort(); }
  private closePluginSessions(pluginId: string) {
    this.snapshot.sessions.filter(s => s.pluginId === pluginId).forEach(s => this.deps.closeSession?.(s));
    this.publish({ sessions: this.snapshot.sessions.filter(s => s.pluginId !== pluginId) });
  }
  install(packInput: PluginPackage, grants: PluginGrant, _source: InstalledPlugin['source'] = 'local') {
    const pack = parsePluginPackage(packInput), old = this.get(pack.manifest.id);
    const entry = pluginRecord(pack, grants);
    if (old) { this.closePluginSessions(pack.manifest.id); entry.data = structuredClone(old.data); entry.enabled = old.enabled; entry.installedAt = old.installedAt; }
    this.invalidate(pack.manifest.id); this.save(old ? this.snapshot.plugins.map(p => p.pack.manifest.id === pack.manifest.id ? entry : p) : [...this.snapshot.plugins, entry]); this.clearError(pack.manifest.id);
    this.log(pack.manifest.id, old ? '更新插件' : '安装插件', 'success', pack.manifest.version);
  }
  setEnabled(pluginId: string, enabled: boolean) {
    if (!this.get(pluginId)) throw new Error('插件不存在. '); this.invalidate(pluginId);
    if (!enabled) { this.closePluginSessions(pluginId); }
    this.save(this.snapshot.plugins.map(p => p.pack.manifest.id === pluginId ? { ...p, enabled } : p)); this.clearError(pluginId);
    this.log(pluginId, enabled ? '启用插件' : '停用插件', 'success', '');
  }
  updateGrants(pluginId: string, grants: PluginGrant) {
    const plugin = this.get(pluginId); if (!plugin) throw new Error('插件不存在. '); const next = normalizeGrant(plugin.pack, grants);
    this.invalidate(pluginId); this.save(this.snapshot.plugins.map(p => p === plugin ? { ...p, grants: next } : p));
    this.clearError(pluginId);
    if (!next.permissions.includes('ui.window')) this.closePluginSessions(pluginId);
    this.log(pluginId, '更新权限', 'success', `${next.permissions.length} 项权限`);
  }
  remove(pluginId: string) { this.invalidate(pluginId); this.closePluginSessions(pluginId); this.save(this.snapshot.plugins.filter(p => p.pack.manifest.id !== pluginId)); this.clearError(pluginId); this.log(pluginId, '卸载插件', 'success', ''); }
  reportError(pluginId: string, message: string) { if (!this.get(pluginId)?.enabled) return; this.publish({ errors: { ...this.snapshot.errors, [pluginId]: message.slice(0, 500) } }); this.log(pluginId, '插件页面', 'error', message); }
  clearError(pluginId: string) { const errors = { ...this.snapshot.errors }; delete errors[pluginId]; this.publish({ errors }); }
  restart(pluginId: string) { this.invalidate(pluginId); this.clearError(pluginId); this.log(pluginId, '重新加载', 'success', ''); }
  clearLogs(pluginId?: string) { this.publish({ logs: pluginId ? this.snapshot.logs.filter(l => l.pluginId !== pluginId) : [] }); }
  log(pluginId: string, method: string, state: PluginLog['state'], message: string) {
    this.publish({ logs: [{ id: id(), pluginId, at: new Date().toISOString(), method, state, message: message.slice(0, 500) }, ...this.snapshot.logs].slice(0, 160) });
  }
  createSession(pluginId: string, viewId: string, windowLabel?: string): PluginSession {
    this.validateView(pluginId, viewId); assertPluginPermission(this.get(pluginId), 'ui.window');
    if (this.snapshot.sessions.length >= 8) throw new Error('最多同时打开 8 个插件窗口. ');
    const session = { id: id(), pluginId, viewId, windowLabel, openedAt: new Date().toISOString() };
    this.publish({ sessions: [...this.snapshot.sessions, session] }); return session;
  }
  endSession(sessionId: string) { this.publish({ sessions: this.snapshot.sessions.filter(s => s.id !== sessionId) }); }
  session(sessionId: string) { return this.snapshot.sessions.find(s => s.id === sessionId); }
  validateView(pluginId: string, viewId: string) { const plugin = this.get(pluginId); assertPluginPermission(plugin); if (!plugin!.pack.views.some(v => v.id === viewId)) throw new Error('插件页面不存在. '); return plugin!; }
  context(pluginId: string): PluginContext {
    const plugin = this.get(pluginId); assertPluginPermission(plugin); const selected = this.deps.selection();
    const scoped = plugin!.grants.projects === '*' || (selected.projectId && plugin!.grants.projects.includes(selected.projectId));
    return { apiVersion: 1, plugin: { id: pluginId, name: plugin!.pack.manifest.name, version: plugin!.pack.manifest.version }, permissions: [...plugin!.grants.permissions],
      currentProjectId: scoped ? selected.projectId : null, currentFlowId: scoped ? selected.flowId : null, theme: this.deps.theme(), capabilities: { secureStorage: Boolean(this.deps.secrets) },locale:this.deps.locale?.()??{id:'en-US',name:'English',nativeName:'English',direction:'ltr'} };
  }
  createClient(pluginId: string) { const generation = this.generation(pluginId); return { call: (method: string, args?: unknown) => this.invoke(pluginId, method, args, generation) }; }
  async invoke(pluginId: string, method: string, input?: unknown, generation = this.generation(pluginId)): Promise<unknown> {
    const check = (permission?: PluginPermission) => {
      const current = this.get(pluginId); assertPluginPermission(current, permission);
      if (this.generation(pluginId) !== generation) throw new PluginPermissionError('插件授权或版本已改变, 请重新打开页面. '); return current!;
    };
    try {
      if (!methods.has(method as PluginMethod)) throw new PluginPermissionError(`未开放的插件方法: ${method}`);
      const params = argsObject(input); const plugin = check(permissionForMethod[method as PluginMethod]); let result: unknown;
      switch (method) {
        case 'context.get': return this.context(pluginId);
        case 'ui.notify': this.deps.notify(string(params.message, '消息', 200)); return;
        case 'ui.openPanel': { const view = string(params.viewId, '页面'); this.validateView(pluginId, view); this.deps.openPanel(pluginId, view); return; }
        case 'ui.openWindow': { const view = string(params.viewId, '页面'); this.validateView(pluginId, view); await this.deps.openWindow(pluginId, view); result = undefined; break; }
        case 'ui.openSettings': { if (!this.deps.openSettings) throw new Error('插件设置暂不可用. '); this.deps.openSettings(pluginId); return; }
        case 'ui.copyText': { if (!this.deps.copyText) throw new Error('剪贴板不可用. '); await this.deps.copyText(string(params.text, '复制内容', 65_536)); break; }
        case 'ui.pickPath': case 'ui.readText': case 'ui.saveText': {
          if (this.dialogs.has(pluginId)) throw new Error('此插件已有文件窗口打开, 请先完成选择. ');
          const abort = new AbortController(); this.dialogs.set(pluginId, abort);
          try {
            if (method === 'ui.pickPath') { if (params.kind !== 'file' && params.kind !== 'directory') throw new Error('请选择文件或目录. '); if (!this.deps.pickPath) throw new Error('文件选择不可用. '); result = await this.deps.pickPath(params.kind, params.initialPath===undefined||params.initialPath===''?undefined:string(params.initialPath,'初始路径',4096)); }
            else if (method === 'ui.readText') { if (!this.deps.readText) throw new Error('文本导入不可用. '); result = await this.deps.readText(); if (result && (result as { contents: string }).contents.length > 65_536) throw new Error('命令文本超过 64 KiB. '); }
            else { if (!this.deps.saveText) throw new Error('文本导出不可用. '); const filename = string(params.filename, '文件名', 160); if (/[\\/:*?"<>|\r\n]/.test(filename) || filename === '.' || filename === '..') throw new Error('请使用不含路径的文件名. '); result = await this.deps.saveText(string(params.text, '导出内容', 65_536), filename, abort.signal); }
          } finally { this.dialogs.delete(pluginId); }
          break;
        }
        case 'workspace.listProjects':
          result = this.deps.projects().filter(p => plugin.grants.projects === '*' || plugin.grants.projects.includes(p.project_id)).map(p => ({ id: p.project_id, name: p.name,
            flows: p.flows.map(f => ({ id: f.flow_id, name: f.name, steps: f.steps.length })), servers: p.ssh_bindings.map(s => ({ id: s.binding_id, name: s.name })) })); break;
        case 'workspace.variables': {
          const projectId = string(params.projectId, '项目'); assertProjectScope(plugin, projectId); const project = this.deps.projects().find(p => p.project_id === projectId); if (!project) throw new Error('项目已不存在. ');
          result = { project: { ...project.variables }, environment: Object.assign({}, ...(project.environment_sets ?? []).filter(e => e.autoLoad && e.scope !== 'remote').map(e => e.values)), builtins: { 'project.root': project.root_dir, 'project.name': project.name } }; break;
        }
        case 'workspace.appendCommand': {
          const value: AppendCommand = { projectId: string(params.projectId, '项目'), flowId: string(params.flowId, '流程'), name: string(params.name, '步骤名称', 64), command: string(params.command, '命令', 65_536) };
          if (params.cwd !== undefined) { if (typeof params.cwd !== 'string' || params.cwd.length > 4096 || /[\0\r\n]/.test(params.cwd)) throw new Error('工作目录格式不正确. '); value.cwd = params.cwd; }
          if (params.kind !== undefined) { if (!['Cmd', 'PowerShell7', 'Sh'].includes(String(params.kind))) throw new Error('不支持此命令解释器. '); value.kind = params.kind as AppendCommand['kind']; }
          assertProjectScope(plugin, value.projectId);
          const project = this.deps.projects().find(p => p.project_id === value.projectId); if (!project?.flows.some(f => f.flow_id === value.flowId)) throw new Error('目标项目或流程已不存在. ');
          const append = () => { const current = check('workspace.write'); assertProjectScope(current, value.projectId); return this.deps.appendCommand(value); }; result = await mockRequest('pluginUse', append); break;
        }
        case 'storage.get': { const key = storageKey(params.key); result = Object.prototype.hasOwnProperty.call(plugin.data, key) ? structuredClone(plugin.data[key]) : null; break; }
        case 'secrets.get': case 'secrets.set': case 'secrets.remove': {
          if (!this.deps.secrets) throw new Error('当前环境不提供系统安全存储，请使用支持该功能的桌面版。');
          const key = storageKey(params.key);
          // Namespace is derived from the authenticated frame, never from input.
          if (method === 'secrets.get') result = await this.deps.secrets.get(pluginId, key);
          else if (method === 'secrets.remove') result = await this.deps.secrets.remove(pluginId, key);
          else {
            if (typeof params.value !== 'string' || new TextEncoder().encode(params.value).length > 16_384) throw new Error('秘密值必须是最多 16 KiB 的文本。');
            result = await this.deps.secrets.set(pluginId, key, params.value);
          }
          break;
        }
        case 'storage.set': case 'storage.remove': {
          const key = storageKey(params.key); const value = params.value === undefined ? null : JSON.parse(JSON.stringify(params.value));
          const data = { ...plugin.data }; if (method === 'storage.set') data[key] = value; else delete data[key];
          if (JSON.stringify(data).length > 128_000) throw new Error('插件存储超过 128 KiB. ');
          this.save(this.snapshot.plugins.map(p => p === plugin ? { ...p, data } : p)); result = undefined; break;
        }
      }
      check(permissionForMethod[method as PluginMethod]);
      this.log(pluginId, method, 'success', '完成'); return result;
    } catch (reason) { this.log(pluginId, method, reason instanceof PluginPermissionError ? 'denied' : 'error', reason instanceof Error ? reason.message : String(reason)); throw reason; }
  }
}
