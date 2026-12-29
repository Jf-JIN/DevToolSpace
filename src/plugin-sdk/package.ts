import { PLUGIN_API_VERSION, type PluginLink, type PluginPackage, type PluginPermission } from './types.ts';
import { pluginIconSvg } from './icon.ts';
const MAX_PACKAGE = 1024 * 1024;
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('插件包内容必须为对象. '); return value as Record<string, unknown>;
}
function text(value: unknown, label: string, limit: number, optional = false) {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim())) throw new Error(`${label}格式不正确, 最多 ${limit} 个字符. `); return value;
}
function list(value: unknown, label: string, limit = 16): unknown[] { if (value === undefined) return []; if (!Array.isArray(value) || value.length > limit) throw new Error(`${label}最多 ${limit} 项. `); return value; }
function identifier(value: unknown) { const result = text(value, '标识', 100); if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(result) || Object.prototype.hasOwnProperty.call(Object.prototype, result) || result === 'prototype') throw new Error('标识只能包含字母、数字、点、横线和下划线, 不能使用保留名称. '); return result; }
export function parsePluginPackage(input: string | unknown, knownPermissions: readonly string[]): PluginPackage {
  if (typeof input === 'string' && input.length > MAX_PACKAGE) throw new Error('插件包不能超过 1 MiB. ');
  let value: unknown; try { value = typeof input === 'string' ? JSON.parse(input) : input; } catch { throw new Error('插件包不是有效 JSON. '); }
  if(new TextEncoder().encode(JSON.stringify(value)).length>MAX_PACKAGE)throw new Error('插件包不能超过 1 MiB. ');
  const root = object(value); if (root.schemaVersion !== 1) throw new Error('不支持此插件包格式, 请使用 schemaVersion 1. ');
  const m = object(root.manifest); if (m.apiVersion !== PLUGIN_API_VERSION) throw new Error(`插件 API ${String(m.apiVersion)} 与当前 API ${PLUGIN_API_VERSION} 不兼容. `);
  const version = text(m.version, '版本', 48); if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) throw new Error('插件版本请使用 1.0.0 格式. ');
  const permissions = list(m.permissions, '权限', 24).map(raw => { const request = typeof raw === 'string' ? { name: raw } : object(raw); const name = String(request.name);
    if (!knownPermissions.includes(name)) throw new Error(`不支持的插件权限: ${name}`);
    return { name: name as PluginPermission, reason: text(request.reason, '权限用途', 160, true) };
  });
  if (new Set(permissions.map(p => p.name)).size !== permissions.length) throw new Error('权限声明不能重复. ');
  const views = list(root.views, '插件页面', 8).map(raw => { const view = object(raw); return { id: identifier(view.id), title: text(view.title, '页面名称', 48),
    html: text(view.html, '页面 HTML', 200_000, true), css: text(view.css, '页面样式', 100_000, true), js: text(view.js, '页面脚本', 800_000, true) }; });
  if (!views.length || new Set(views.map(v => v.id)).size !== views.length) throw new Error('插件至少需要一个页面, 页面标识不能重复. ');
  const contributes = root.manifest && m.contributes !== undefined ? object(m.contributes) : {};
  const links = (key: 'navigation' | 'project' | 'toolbar' | 'step', permission: PluginPermission): PluginLink[] => {
    const items = list(contributes[key], 'UI 扩展', 8).map(raw => { const item = object(raw); return { id: identifier(item.id), title: text(item.title, '扩展名称', 32), view: identifier(item.view) }; });
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('同一区域的扩展标识不能重复. ');
    if (items.some(item => !views.some(view => view.id === item.view))) throw new Error('UI 扩展引用了不存在的页面. ');
    if (items.length && !permissions.some(p => p.name === permission)) throw new Error(`UI 扩展需要声明 ${permission} 权限. `); return items;
  };
  return { schemaVersion: 1, manifest: { id: identifier(m.id), name: text(m.name, '插件名称', 64).trim(), version, apiVersion: PLUGIN_API_VERSION,
    author: text(m.author, '作者', 64, true), description: text(m.description, '说明', 300, true), permissions,
    ...(pluginIconSvg(m.icon) ? { icon: pluginIconSvg(m.icon) } : {}),
    contributes: { navigation: links('navigation', 'ui.navigation'), project: links('project', 'ui.project'), toolbar: links('toolbar', 'ui.toolbar'), step: links('step', 'ui.step') } }, views };
}
export function serializePluginPackage(pack: PluginPackage) { return JSON.stringify(pack, null, 2); }
