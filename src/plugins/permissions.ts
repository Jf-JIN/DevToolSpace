import { PERMISSIONS, type InstalledPlugin, type PluginGrant, type PluginPermission } from './types.ts';
export class PluginPermissionError extends Error { constructor(message: string) { super(message); this.name = 'PluginPermissionError'; } }
export function assertPluginPermission(plugin: InstalledPlugin | undefined, name?: PluginPermission) {
  if (!plugin?.enabled) throw new PluginPermissionError('插件已停用或移除. ');
  if (name && (!plugin.pack.manifest.permissions.some(p => p.name === name) || !plugin.grants.permissions.includes(name))) throw new PluginPermissionError(`未授权: ${PERMISSIONS[name].label}. 请在插件权限中修改. `);
}
export function assertProjectScope(plugin: InstalledPlugin, projectId: string) {
  if (plugin.grants.projects !== '*' && !plugin.grants.projects.includes(projectId)) throw new PluginPermissionError('此项目不在插件授权范围内. ');
}
function normalPath(path: string) {
  if (path.includes('\0') || /[\r\n]/.test(path)) return null;
  const source = path.replace(/\\/g, '/'); const windows = /^[a-zA-Z]:\//.test(source);
  if (!windows && !source.startsWith('/')) return null;
  const parts: string[] = []; for (const part of source.split('/')) { if (part === '..') { if (!parts.length) return null; parts.pop(); } else if (part && part !== '.') parts.push(part); }
  const normalized = (windows ? '' : '/') + parts.join('/'); return windows ? normalized.toLowerCase() : normalized;
}
export function assertReadPath(plugin: InstalledPlugin, path: string) {
  const candidate = normalPath(path); const allowed = plugin.grants.readPaths.map(normalPath).filter((p): p is string => Boolean(p));
  if (!candidate || !allowed.some(base => candidate === base || candidate.startsWith(base.replace(/\/$/, '') + '/'))) throw new PluginPermissionError('文件不在已授权的目录内. ');
}
export function normalizeGrant(plugin: InstalledPlugin['pack'], grant: PluginGrant): PluginGrant {
  if (!grant || !Array.isArray(grant.permissions) || (grant.projects !== '*' && (!Array.isArray(grant.projects) || grant.projects.some(p => typeof p !== 'string'))) || !Array.isArray(grant.readPaths)) throw new Error('授权配置格式不正确. ');
  const declared = new Set(plugin.manifest.permissions.map(p => p.name));
  if (grant.permissions.some(name => !declared.has(name))) throw new Error('不能授予插件未声明的权限. ');
  if (grant.readPaths.length > 32 || grant.readPaths.some(path => typeof path !== 'string' || !normalPath(path))) throw new Error('文件授权范围需要填写绝对目录, 每行一项. ');
  return { permissions: [...new Set(grant.permissions)], projects: grant.projects === '*' ? '*' : [...new Set(grant.projects)], readPaths: [...new Set(grant.readPaths.map(p => p.trim()))] };
}
