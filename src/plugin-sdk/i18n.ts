import type { PluginLocale } from './types.ts';

export type PluginMessages = Record<string, string>;
export type TranslationValues = readonly unknown[] | Readonly<Record<string, unknown>>;
export type PluginI18nOptions = { messages: Record<string, PluginMessages>; fallbackLocale?: string };
export type PluginLocaleSource = { getLocale(): PluginLocale; onLocaleChange(listener: (locale: PluginLocale) => void): () => void };
export type PluginTranslator = {
  t(key: string, values?: TranslationValues): string;
  getLocale(): PluginLocale;
  getResolvedLocale(): string;
  getDirection(): 'ltr' | 'rtl';
  /** Stable primitive snapshot for React useSyncExternalStore. */
  getSnapshot(): string;
  subscribe(listener: () => void): () => void;
  addMessages(locale: string, messages: PluginMessages): void;
  removeMessages(locale: string): void;
  dispose(): void;
};
export interface PluginI18n extends PluginLocaleSource {
  createTranslator(options: PluginI18nOptions): PluginTranslator;
}
const english: PluginLocale = Object.freeze({ id: 'en-US', name: 'English', nativeName: 'English', direction: 'ltr' });
function localeId(value: string) {
  if(typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/i.test(value)) throw new Error('Invalid plugin locale ID');
  try { return Intl.getCanonicalLocales(value)[0]; } catch { return value; }
}
function script(id:string) { try { return new Intl.Locale(id).maximize().script; } catch { return undefined; } }
function matching(id:string, available:string[]):string[] {
  const result:string[]=[]; const add=(value:string)=>{const found=available.find(k=>k.toLowerCase()===value.toLowerCase());if(found&&!result.includes(found))result.push(found);};
  let parent=id;while(parent){add(parent);const dash=parent.lastIndexOf('-');if(dash<0)break;parent=parent.slice(0,dash);}
  const base=id.split('-')[0].toLowerCase(), writing=script(id);
  for(const candidate of [...available].sort())if(candidate.split('-')[0].toLowerCase()===base&&(!writing||!script(candidate)||script(candidate)===writing))add(candidate);
  return result;
}
function dictionary(input:PluginMessages):PluginMessages {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Plugin messages must be a text dictionary');
  const entries=Object.entries(input);if(entries.length>4096||entries.some(([key,value])=>key.length>8192||typeof value!=='string'||value.length>8192)||new TextEncoder().encode(JSON.stringify(input)).length>1024*1024)throw new Error('Plugin language dictionary exceeds its limits');
  return Object.assign(Object.create(null),Object.fromEntries(entries));
}
/** Local, optional translation engine. Dictionaries belong only to this instance. */
export function createTranslator(options:PluginI18nOptions, source:PluginLocaleSource={getLocale:()=>english,onLocaleChange:()=>()=>{}}):PluginTranslator {
  const fallback=localeId(options.fallbackLocale??'en-US'), packs=new Map<string,PluginMessages>(), listeners=new Set<()=>void>();
  if(!options.messages||typeof options.messages!=='object'||Array.isArray(options.messages)||Object.keys(options.messages).length>128)throw new Error('Invalid plugin language packs');
  for(const [id,messages] of Object.entries(options.messages)){const normalized=localeId(id);if([...packs.keys()].some(k=>k.toLowerCase()===normalized.toLowerCase()))throw new Error('Duplicate plugin locale ID');packs.set(normalized,dictionary(messages));}
  let revision=0, stop:(()=>void)|undefined;
  let lookupKey='',lookup:string[]=[];
  const choices=()=>{const id=source.getLocale().id,key=id+'\0'+revision;if(key!==lookupKey){const available=[...packs.keys()];lookup=[...new Set([...matching(id,available),...matching(fallback,available)])];lookupKey=key;}return lookup;};
  const notify=()=>{for(const listener of [...listeners])listener();};
  const translator:PluginTranslator={
    t(key,values){let text=key;for(const id of choices()){const pack=packs.get(id)!;if(Object.prototype.hasOwnProperty.call(pack,key)){text=pack[key];break;}}
      return text.replace(/\{([\w.-]+)\}/g,(original,name:string)=>{if(!values||!Object.prototype.hasOwnProperty.call(values,name))return original;return String((values as Record<string,unknown>)[name]??'');});},
    getLocale:()=>({...source.getLocale()}),
    getResolvedLocale:()=>choices()[0]??fallback,
    getDirection(){const id=translator.getResolvedLocale();if(id.toLowerCase()===source.getLocale().id.toLowerCase())return source.getLocale().direction;return /^(ar|fa|he|ur|ps|dv|yi)(-|$)/i.test(id)?'rtl':'ltr';},
    getSnapshot:()=>JSON.stringify([source.getLocale(),revision]),
    subscribe(listener){listeners.add(listener);if(!stop)stop=source.onLocaleChange(notify);return()=>{listeners.delete(listener);if(!listeners.size){stop?.();stop=undefined;}};},
    addMessages(id,messages){id=localeId(id);const existing=[...packs.keys()].find(k=>k.toLowerCase()===id.toLowerCase());if(!existing&&packs.size>=128)throw new Error('Too many plugin language packs');const merged=dictionary(Object.assign(Object.create(null),packs.get(existing??id),dictionary(messages)));packs.set(existing??id,merged);revision++;notify();},
    removeMessages(id){const existing=[...packs.keys()].find(k=>k.toLowerCase()===id.toLowerCase());if(existing&&packs.delete(existing)){revision++;notify();}},
    dispose(){stop?.();stop=undefined;listeners.clear();},
  };
  return translator;
}
