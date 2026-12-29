import { readCache, writeCache } from '../utils/cache.ts';
import { parsePluginPackage } from './manifest.ts';
import { normalizeGrant } from './permissions.ts';
import { PLUGIN_CACHE_KEY, type InstalledPlugin, type PluginGrant, type PluginPackage } from './types.ts';
export function pluginRecord(pack: PluginPackage, grants: PluginGrant, _source: InstalledPlugin['source'] = 'local'): InstalledPlugin {
  return { pack: structuredClone(pack), grants: normalizeGrant(pack, grants), source: 'local', enabled: true, installedAt: new Date().toISOString(), data: {} };
}
/** Restore installed packages only; a new catalog has no default plugins. */
export function readPluginCatalog(): { plugins: InstalledPlugin[]; error: string } {
  const raw = readCache(PLUGIN_CACHE_KEY);
  if (!raw) return { plugins: [], error: '' };
  try {
    const values: unknown = JSON.parse(raw);
    if(values&&typeof values==='object'&&!Array.isArray(values)&&'restoreError'in values)throw new Error(String(values.restoreError));
    if (!Array.isArray(values)) throw new Error('不是有效列表');
    const plugins = values.map(value => {
      const p = value as InstalledPlugin, restored = structuredClone(p.pack);
      // Retired capabilities never survive restoration. Package code and private
      // data remain available so users can explicitly import an updated package.
      restored.manifest.permissions = restored.manifest.permissions.filter(request => !request.name.startsWith('backend.'));
      const pack = parsePluginPackage(restored), grants = { ...p.grants, permissions: p.grants.permissions.filter(name => !name.startsWith('backend.')) };
      return { ...pluginRecord(pack, grants), enabled: Boolean(p.enabled),
        installedAt: typeof p.installedAt === 'string' ? p.installedAt : new Date().toISOString(),
        data: p.data && typeof p.data === 'object' && !Array.isArray(p.data) ? p.data : {} };
    });
    if (new Set(plugins.map(p => p.pack.manifest.id)).size !== plugins.length) throw new Error('插件标识重复');
    return { plugins, error: '' };
  } catch (reason) {
    return { plugins: [], error: `插件配置读取失败: ${String(reason)}. 可导出原配置后重新安装插件. ` };
  }
}
export function writePluginCatalog(plugins: InstalledPlugin[]) { writeCache(PLUGIN_CACHE_KEY, JSON.stringify(plugins)); }
