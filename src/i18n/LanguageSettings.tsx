import { useState } from 'react';
import { Select } from '../components/Select';
import { Icon } from '../components/Icon';
import { ResetButton } from '../components/ResetButton';
import { useFeedback } from '../components/Feedback';
import { desktop } from '../api/desktop';
import { errorText } from '../utils/format';
import { useLanguage, installLanguage, parseLanguagePack, t } from './index';
import { LanguageExamples } from './LanguageExamples';
export function LanguageSettings() {
  const language = useLanguage(), {toast,confirm} = useFeedback(), [busy,setBusy] = useState(false);
  const [examples, setExamples] = useState(false);
  async function importPack() {
    setBusy(true);
    try { const file = await desktop.readText(); if (!file) return; const pack = parseLanguagePack(JSON.parse(file.contents));
      if (language.packs.some(p => p.id.toLowerCase() === pack.id.toLowerCase()) && !await confirm({title:t("Replace language pack?"),description:pack.nativeName,label:t("Replace")})) return;
      const existing = language.packs.find(p => p.id.toLowerCase() === pack.id.toLowerCase());
      if (existing) pack.id = existing.id;
      await installLanguage(pack); language.select(pack.id); toast(t("Language pack imported"));
    } catch (e) { toast(errorText(e), true); } finally { setBusy(false); }
  }
  return <><div className="setting-row language-setting-row"><label>{t("Interface language")}</label><Select aria-label={t("Interface language")} value={language.selected} onChange={e => language.select(e.target.value)}>{language.packs.map(p => <option key={p.id} value={p.id}>{p.nativeName} · {p.id}</option>)}</Select><button className="button small" onClick={()=>setExamples(true)}><Icon name="file" size={14}/>{t("Language pack examples")}</button><button className="button small" disabled={busy} onClick={()=>void importPack()}><Icon name="import" size={14}/>{t("Import language pack")}</button><button className="icon-button" title={t("Refresh language packs")} disabled={busy} onClick={()=>void language.refresh().catch(e=>toast(errorText(e),true))}><Icon name="refresh" size={15}/></button><button className="icon-button" title={t("Open language pack folder")} onClick={()=>void desktop.openFolder('languages').catch(e=>toast(errorText(e),true))}><Icon name="folder" size={15}/></button><ResetButton changed={language.selected!==language.defaultLanguage} label={t("Reset interface language")} title={t("Restore default settings") + ": " + language.packs.find(pack => pack.id === language.defaultLanguage)?.nativeName} onClick={()=>language.reset()}/></div>{language.warnings.map((w,i)=><div className="notice notice-error" key={i}>{w}</div>)}{examples&&<LanguageExamples onClose={()=>setExamples(false)}/>}</>;
}
