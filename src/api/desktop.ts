import { invoke, isTauri } from '@tauri-apps/api/core';
import { configureCachePersistence, flushCache, readCache, writeCacheLocal } from '../utils/cache.ts';
import { previewStoragePaths, validateStorageChoice, type StorageChoice, type StoragePaths } from '../utils/storage-paths.ts';
import { browserPickPath, browserReadText, browserSaveText, browserSaveFile, type ChosenTextFile } from '../utils/files.ts';
import { saveNativeFile, type SaveDestination, type SaveOptions } from '../utils/native-save.ts';
const preferenceKey = 'devtoolspace.storage-choice.v1';
let paths: StoragePaths | null = null; let startup: Promise<StoragePaths> | null = null;
let showing: Promise<void> | null = null;
const platform = () => typeof navigator !== 'undefined' && /win/i.test(navigator.userAgent) ? 'windows' : 'linux';
const nativeSave = (contents: Uint8Array, filename: string, options?: SaveOptions) => saveNativeFile({ choose: filename => invoke<SaveDestination | null>('select_export_file', { filename }), write: (ticket, contents) => invoke('write_export_file', { ticket, contents: Array.from(contents) }), discard: ticket => invoke('discard_export_file', { ticket }) }, filename, contents, options);
export const desktop = { isNative: () => typeof window !== 'undefined' && isTauri(),
  async resetWindowGeometry(): Promise<void> {
    if (!desktop.isNative()) throw new Error('Available in the desktop app');
    await invoke<void>('reset_main_window_geometry');
  },
  async pluginSecret(pluginId: string, key: string, operation: 'get' | 'set' | 'remove', value: string | null = null): Promise<string | null> {
    if (!desktop.isNative()) throw new Error('系统安全存储仅在桌面版可用。');
    await flushCache();
    return invoke('plugin_secret', { pluginId, key, operation, value });
  },
  async openFolder(kind: 'config' | 'state' | 'languages' | 'plugins'): Promise<void> { if (!desktop.isNative()) throw new Error('浏览器不能打开系统文件夹, 请使用桌面版. '); await invoke('open_storage_folder', { kind }); },
  listLanguagePacks: (): Promise<{packs: unknown[]; warnings: string[]}> => desktop.isNative() ? invoke('list_language_packs') : Promise.resolve({packs:[],warnings:[]}),
  installLanguagePack: (pack: unknown): Promise<void> => desktop.isNative() ? invoke('install_language_pack',{pack}) : Promise.resolve(),
  openPluginWindow: (sessionId: string, title: string): Promise<void> => invoke('open_plugin_window', { sessionId, title }),
  async tracePluginWindow(phase: string, detail = '') { if (desktop.isNative()) await invoke('trace_plugin_window', { phase, detail: detail.slice(0, 1000) }).catch(() => undefined); },
  closePluginWindow: (sessionId: string): Promise<void> => invoke('close_plugin_window', { sessionId }),
  copyPluginText: (text: string): Promise<void> => desktop.isNative() ? invoke('copy_plugin_text', { text }) : navigator.clipboard.writeText(text),
  pickPath: (kind: 'file' | 'directory', initialPath?: string) => desktop.isNative() ? invoke<string | null>('pick_path', { directory: kind === 'directory', initialPath: initialPath || null }) : browserPickPath(kind),
  readText: (kind: 'json' | 'commands' = 'json'): Promise<ChosenTextFile | null> => desktop.isNative() ? invoke('import_text', { kind }) : browserReadText(),
  saveText: (contents: string, filename: string, options?: SaveOptions): Promise<string | null> => desktop.isNative() ? nativeSave(new TextEncoder().encode(contents), filename, options) : Promise.resolve(browserSaveText(contents, filename)),
  saveFile: (contents: Uint8Array, filename: string, mime: string, options?: SaveOptions): Promise<string | null> => desktop.isNative() ? nativeSave(contents, filename, options) : Promise.resolve(browserSaveFile(contents, filename, mime)),
  readScript: (path: string, baseDir: string | null): Promise<string> => desktop.isNative() ? invoke('read_script', { path, baseDir }) : Promise.reject(new Error('浏览器不能按配置路径读取本地脚本; 请在桌面版导出, 或取消“包含本地脚本文件”. ')),
  async setTitle(title: string) { if (typeof document !== 'undefined') document.title = title; if (desktop.isNative()) await invoke('set_window_title', { title }); },
  async initialize(): Promise<StoragePaths> {
    if (!startup) startup = (async () => {
      if (desktop.isNative()) {
        const result = await invoke<{ paths: StoragePaths; cache: Record<string, string>; warnings?: string[] }>('storage_bootstrap');
        // Native files are authoritative. Missing files must not resurrect stale WebView data.
        const nativeKeys = ['devtoolspace.ui-simulator.workspace.v2', 'devtoolspace.ui-simulator.history.v2', 'devtoolspace.ui-simulator.catalog.v1', 'devtoolspace.themes.v1', 'devtoolspace.terminal.v1', 'devtoolspace.sidebar.collapsed', 'devtoolspace.plugins.v1', 'devtoolspace.locale.v1', 'devtoolspace.onboarding.v1'];
        const empty: Record<string,string> = { 'devtoolspace.ui-simulator.catalog.v1':'{"templates":[],"plugins":[]}', 'devtoolspace.plugins.v1':'[]', 'devtoolspace.ui-simulator.history.v2':'[]', 'devtoolspace.terminal.v1':'{}', 'devtoolspace.locale.v1':'null', 'devtoolspace.onboarding.v1':'null', 'devtoolspace.sidebar.collapsed':'false' };
        nativeKeys.forEach(key => writeCacheLocal(key, result.cache[key] ?? empty[key] ?? 'null'));
        Object.entries(result.cache).forEach(([key, value]) => writeCacheLocal(key, value));
        configureCachePersistence((key, value) => invoke('storage_write', { key, value })); paths = result.paths;
        window.dispatchEvent(new CustomEvent('desktop-cache-hydrated'));
        result.warnings?.forEach(message => window.dispatchEvent(new CustomEvent('desktop-storage-error', { detail: message })));
      } else {
        let choice: StorageChoice = { mode: 'system' }; try { choice = JSON.parse(readCache(preferenceKey) ?? 'null') ?? choice; } catch { /* use platform default */ }
        paths = previewStoragePaths(choice, platform());
      }
      return paths!;
    })().catch(error => { startup = null; throw error; });
    return startup;
  },
  async setStorage(choice: StorageChoice): Promise<StoragePaths> {
    const current = await desktop.initialize().catch(() => previewStoragePaths({ mode: 'system' }, platform())); validateStorageChoice(choice, current.platform); await flushCache();
    paths = desktop.isNative() ? await invoke<StoragePaths>('storage_set_paths', { choice }) : previewStoragePaths(choice, current.platform);
    startup = Promise.resolve(paths); writeCacheLocal(preferenceKey, JSON.stringify(choice)); return paths;
  },
  async showWindow(focus = false) {
    if (!desktop.isNative()) return;
    if (focus) { await invoke<void>('show_ready_window', { focus: true }); return; }
    showing ??= invoke<void>('show_ready_window').finally(() => { showing = null; });
    await showing;
  },
};
