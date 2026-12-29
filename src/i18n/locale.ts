export type BuiltinLanguage = 'zh-CN' | 'en-US';
type LanguageEnvironment = { language?: string; languages?: readonly string[] };

// Chinese macrolanguage members from the IANA Language Subtag Registry, plus
// the ISO 639-2 aliases. Script, region, dialect and legacy zh-* tags all match.
// https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry
const chineseLanguages = new Set([
  'zh', 'zho', 'chi', 'cdo', 'cjy', 'cmn', 'cnp', 'cpx', 'csp', 'czh', 'czo',
  'gan', 'hak', 'hnm', 'hsn', 'luh', 'lzh', 'mnp', 'nan', 'wuu', 'yue',
]);

export function defaultLanguageForLocale(locale: string): BuiltinLanguage {
  const language = locale.trim().toLowerCase().split(/[-_.@]/, 1)[0];
  return chineseLanguages.has(language) ? 'zh-CN' : 'en-US';
}

export function systemDefaultLanguage(environment: LanguageEnvironment | undefined = typeof navigator === 'undefined' ? undefined : navigator): BuiltinLanguage {
  // Use the primary language; a secondary Chinese preference must not override
  // a non-Chinese system language.
  const locale = environment?.language?.trim() || environment?.languages?.find(value => value.trim()) || '';
  return defaultLanguageForLocale(locale);
}

export function readLanguageChoice(value: string | null, fallback = systemDefaultLanguage()): string {
  try {
    const saved: unknown = JSON.parse(value ?? 'null');
    return typeof saved === 'string' && saved.trim() ? saved : fallback;
  } catch { return fallback; }
}
