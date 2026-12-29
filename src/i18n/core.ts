import chinese from './zh-CN.json' with { type: 'json' };
import english from './en-US.json' with { type: 'json' };

export type LanguagePack = { schemaVersion: 1; id: string; name: string; nativeName: string; direction?: 'ltr' | 'rtl'; messages: Record<string, string> };
const englishMessages: Record<string, string> = english.messages;
// Older packs and a few model label maps use Chinese text. Only this compatibility
// boundary converts those labels; the public dictionaries always use English keys.
const legacyKeys = new Map(Object.entries(chinese.messages).map(([key, text]) => [text, key]));
export function messageKey(source: string): string {
  return Object.prototype.hasOwnProperty.call(englishMessages, source) ? source : legacyKeys.get(source) ?? source;
}
export function parseLanguagePack(input: unknown, external = true): LanguagePack {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('语言包必须是 JSON 对象');
  const p = input as LanguagePack;
  if (new TextEncoder().encode(JSON.stringify(p)).length > 1024 * 1024) throw new Error('语言包超过 1 MiB');
  if (p.schemaVersion !== 1 || !/^[a-z][a-z0-9-]{0,63}$/i.test(p.id) || external && ['zh-cn','en-us'].includes(p.id.toLowerCase())) throw new Error('语言包 ID 或格式版本无效');
  if (![p.name,p.nativeName].every(v => typeof v === 'string' && v.trim() && v.length <= 200) || p.direction && !['ltr','rtl'].includes(p.direction)) throw new Error('语言包名称或方向无效');
  if (!p.messages || typeof p.messages !== 'object' || Array.isArray(p.messages) || Object.entries(p.messages).length > 4096 || Object.entries(p.messages).some(([k,v]) => k.length > 8192 || typeof v !== 'string' || v.length > 8192)) throw new Error('语言包 messages 无效');
  const pack = structuredClone(p);
  const entries = Object.entries(pack.messages);
  // An explicit English key wins when a transitional pack contains both forms.
  pack.messages = Object.fromEntries([
    ...entries.filter(([key]) => messageKey(key) !== key).map(([key, value]) => [messageKey(key), value]),
    ...entries.filter(([key]) => messageKey(key) === key),
  ]);
  return pack;
}
export function formatMessage(source: string, messages: Record<string,string>, values: readonly unknown[] = []) {
  const key = messageKey(source);
  const text = Object.prototype.hasOwnProperty.call(messages, key) ? messages[key]
    : Object.prototype.hasOwnProperty.call(englishMessages, key) ? englishMessages[key] : key;
  return text.replace(/\{(\d+)\}/g, (original, index) => Number(index) < values.length ? String(values[Number(index)] ?? '') : original);
}
