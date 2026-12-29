import { useEffect, useSyncExternalStore } from 'react';
import { desktop } from '../api/desktop';
import { readCache, writeCache } from '../utils/cache';
import zh from './zh-CN.json';
import en from './en-US.json';
import { formatMessage, parseLanguagePack, type LanguagePack } from './core';
import { readLanguageChoice, systemDefaultLanguage } from './locale';
export { parseLanguagePack, type LanguagePack } from './core';
const key = 'devtoolspace.locale.v1', importedKey = 'devtoolspace.language-packs.v1';
const builtins = [zh,en] as LanguagePack[];
let packs = [...builtins], revision = 0, selected: string = systemDefaultLanguage(), warnings: string[] = [];
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const subscribeLanguage = subscribe;
let localeSnapshot: Readonly<{id:string;name:string;nativeName:string;direction:'ltr'|'rtl';revision:number}>;
export function getLanguageSnapshot() { return localeSnapshot; }
function readChoice() { selected = readLanguageChoice(readCache(key)); }
function currentPack() { return packs.find(p => p.id === selected) ?? builtins.find(p => p.id === systemDefaultLanguage())!; }
function notify() { const current = currentPack(); if (typeof document !== 'undefined') { document.documentElement.lang = current.id; document.documentElement.dir = current.direction ?? 'ltr'; } revision++; localeSnapshot=Object.freeze({id:current.id,name:current.name,nativeName:current.nativeName,direction:current.direction??'ltr',revision}); listeners.forEach(fn => fn()); }
readChoice();
notify();
export function t(source: string, values?: readonly unknown[]) { return formatMessage(source, currentPack().messages, values); }
export async function refreshLanguages() {
  readChoice(); const result = await desktop.listLanguagePacks();
  let candidates = result.packs;
  if (!desktop.isNative()) { try { candidates = JSON.parse(readCache(importedKey) ?? '[]'); } catch { candidates = []; } }
  const next = [...builtins]; warnings = [...result.warnings];
  for (const candidate of candidates) { try { const pack = parseLanguagePack(candidate); if (next.some(p => p.id.toLowerCase() === pack.id.toLowerCase())) throw new Error('重复语言包 ID'); next.push(pack); } catch (e) { warnings.push(String(e)); } }
  packs = next; notify();
}
export async function installLanguage(pack: LanguagePack) {
  pack = parseLanguagePack(pack);
  if (desktop.isNative()) await desktop.installLanguagePack(pack);
  else writeCache(importedKey, JSON.stringify([...packs.filter(p => !builtins.some(b => b.id === p.id) && p.id !== pack.id),pack]));
  await refreshLanguages();
}
export function selectLanguage(id:string) { if (!packs.some(p => p.id === id)) return; selected=id;writeCache(key,JSON.stringify(id));notify(); }
/** A secondary window follows its main window without writing user settings. */
export function syncWindowLanguage(id:string) { const next=packs.some(p=>p.id===id)?id:'en-US';if(next!==selected){selected=next;notify();} }
export function useLanguage() {
  useSyncExternalStore(subscribe, () => revision, () => revision);
  return { packs, selected: currentPack().id, defaultLanguage: systemDefaultLanguage(), warnings,
    select:selectLanguage,
    reset() { selected = systemDefaultLanguage(); writeCache(key, 'null'); notify(); }, refresh: refreshLanguages };
}
export function useLanguageStartup() {
  const language = useLanguage();
  useEffect(() => {
    let disposed = false;
    const reload = () => { if (!disposed) void refreshLanguages().catch(e => { warnings = [String(e)]; notify(); }); };
    void desktop.initialize().then(reload).catch(() => undefined);
    window.addEventListener('desktop-cache-hydrated', reload);
    return () => { disposed = true; window.removeEventListener('desktop-cache-hydrated', reload); };
  }, []);
  return language;
}
