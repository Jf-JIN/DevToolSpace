import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Icon } from '../components/Icon';
import { useFeedback } from '../components/Feedback';
import { desktop } from '../api/desktop';
import { errorText } from '../utils/format';
import { languageExample, languageTemplate } from './templates';
import { t } from './index';

export function LanguageExamples({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<'example' | 'template'>('example'), [busy, setBusy] = useState(false);
  const { toast } = useFeedback();
  const pack = mode === 'example' ? languageExample() : languageTemplate();
  const text = JSON.stringify(pack, null, 2) + '\n';
  async function copy() { try { await desktop.copyPluginText(text); toast(t("Language pack contents copied")); } catch (e) { toast(errorText(e), true); } }
  async function save() {
    setBusy(true);
    try { if (await desktop.saveText(text, mode === 'example' ? 'devtoolspace-language-example.fr-FR.json' : 'devtoolspace-language-template.json')) toast(t("Language pack file exported")); }
    catch (e) { toast(errorText(e), true); } finally { setBusy(false); }
  }
  return <Modal title={t("Language pack examples and templates")} wide onClose={onClose}>
    <div className="modal-body">
      <div className="project-tabs" role="tablist" aria-label={t("Language pack example type")}>
        {(['example', 'template'] as const).map(value => <button key={value} role="tab" aria-selected={mode === value} disabled={busy}
          className={mode === value ? 'active' : ''} onClick={() => setMode(value)}
          title={value === 'example' ? t("Import the minimal example directly; missing messages fall back to English") : t("Change the language ID and names, retain message keys and placeholders, and replace source values with translations")}>
          {value === 'example' ? t("Minimal example") : t("Complete template")}
        </button>)}
      </div>
      <pre className="exchange-preview language-template-preview" role="tabpanel" aria-label={t("Language pack JSON preview")} data-selectable><code>{text}</code></pre>
    </div>
    <div className="modal-footer"><button className="button" onClick={onClose}>{t("Close")}</button>
      <button className="button" disabled={busy} onClick={() => void copy()}><Icon name="copy" size={14}/>{t("Copy contents")}</button>
      <button className="button primary" disabled={busy} onClick={() => void save()}><Icon name="export" size={14}/>{busy ? t("Exporting…") : t("Export JSON")}</button>
    </div>
  </Modal>;
}
