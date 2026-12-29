const memory = new Map<string, string>();
type Persist = (key: string, value: string) => Promise<void>;
let persist: Persist | null = null;
let pending: Promise<void> = Promise.resolve();
let lastError: unknown;
export function readCache(key: string) { if (memory.has(key)) return memory.get(key)!; try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; } }
export function writeCacheLocal(key: string, value: string) { memory.set(key, value); try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); } catch { /* retain session state */ } }
export function configureCachePersistence(writer: Persist) { persist = writer; }
export function writeCache(key: string, value: string) {
  writeCacheLocal(key, value);
  if (persist) { const writer = persist; pending = pending.then(() => writer(key, value)).catch(error => { lastError = error; if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('desktop-storage-error', { detail: String(error) })); }); }
}
export async function writeCacheDurable(key: string, value: string) { await flushCache(); if (persist) await persist(key, value); writeCacheLocal(key, value); }
export async function flushCache() { await pending; if (lastError) { const error = lastError; lastError = undefined; throw error; } }
