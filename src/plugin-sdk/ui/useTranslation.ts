import { useSyncExternalStore } from 'react';
import type { PluginTranslator } from '../i18n.ts';
/** The translator owns plugin dictionaries; this hook only subscribes the UI. */
export function useTranslation(translator:PluginTranslator) {
  useSyncExternalStore(translator.subscribe,translator.getSnapshot,translator.getSnapshot);
  return {t:translator.t,locale:translator.getLocale(),resolvedLocale:translator.getResolvedLocale(),direction:translator.getDirection()};
}
