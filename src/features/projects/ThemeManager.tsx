import { t as tr } from "../../i18n";
import { useState } from 'react';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Fields';
import { ResetButton } from '../../components/ResetButton';
import { Icon } from '../../components/Icon';
import { useTheme, builtinThemes, type Theme } from '../../hooks/useTheme';
import { previewId } from '../../utils/id';
import { errorText } from '../../utils/format';
const colors: Record<keyof Theme['colors'], string> = { accent: '强调色', nav: '导航栏', sidebar: '项目树', page: '页面', surface: '输入与面板', text: '正文', muted: '次要文字', line: '分隔线', terminal: '终端背景' };
const fonts: Record<keyof Theme['fonts'], string> = { body: '正文 / 控件', h1: '一级标题', h2: '二级标题', label: '表单标签', caption: '辅助文字', code: '命令 / 终端' };
export function ThemeManager({ onClose }: { onClose: () => void }) {
  const themes = useTheme();
  const [draft, setDraft] = useState<Theme>(structuredClone(themes.themes.find(t => t.id === themes.active)!));
  const [newBase, setNewBase] = useState(draft); const [error, setError] = useState('');
  const baseline = builtinThemes.find(t => t.id === draft.id) ?? themes.themes.find(t => t.id === draft.id) ?? newBase;
  function change(edit: (theme: Theme) => void) { setDraft(old => { const next = structuredClone(old); edit(next); return next; }); setError(''); }
  function add() { const next = { ...structuredClone(draft), id: previewId(), name: '新主题' }; setNewBase(structuredClone(next)); setDraft(next); setError(''); }
  return <Modal title={tr("Manage themes")} wide onClose={onClose}>
    <div className="modal-body theme-manager"><aside className="theme-list">
      {themes.themes.map(t => <button key={t.id} className={draft.id === t.id ? 'active' : ''} onClick={() => { setDraft(structuredClone(t)); setError(''); }}><span style={{ background: t.colors.accent }} />{t.name}{themes.active === t.id && <Icon name="check" size={14} />}</button>)}
      <button className="button small" onClick={add}><Icon name="plus" size={14} />{tr("Add theme")}</button>
    </aside><div className="theme-editor">
      <Field label={tr("Theme name")}><input aria-label={tr("Theme name")} value={draft.name} onChange={e => change(t => { t.name = e.target.value; })} /></Field>
      <h3>{tr("Font size")}</h3><div className="theme-font-grid">{(Object.entries(fonts) as [keyof Theme['fonts'], string][]).map(([name, label]) => <Field key={name} label={tr(label)}><div className="resettable-input">
        <input aria-label={tr("{0} font size",[tr(label)])} type="number" min="10" max="36" value={draft.fonts[name]} onChange={e => change(t => { t.fonts[name] = Number(e.target.value); })} />
        <ResetButton changed={draft.fonts[name] !== baseline.fonts[name]} title={tr("Restore {0} font size",[tr(label)])} label={tr("Reset {0} font size",[tr(label)])} onClick={() => change(t => { t.fonts[name] = baseline.fonts[name]; })} />
      </div></Field>)}</div>
      <h3>{tr("Color")}</h3><div className="theme-color-grid">{(Object.entries(colors) as [keyof Theme['colors'], string][]).map(([name, label]) => <label key={name}>{label}
        <input aria-label={tr("{0} color",[tr(label)])} type="color" value={draft.colors[name]} onChange={e => change(t => { t.colors[name] = e.target.value; })} />
        <ResetButton changed={draft.colors[name].toLowerCase() !== baseline.colors[name].toLowerCase()} title={tr("Restore {0}",[tr(label)])} label={tr("Reset {0}",[tr(label)])} onClick={() => change(t => { t.colors[name] = baseline.colors[name]; })} />
      </label>)}</div>
      <div className="theme-preview" style={{ background: draft.colors.surface, color: draft.colors.text, borderColor: draft.colors.line }}><strong style={{ fontSize: draft.fonts.h1 }}>{tr("Title preview")}</strong><span style={{ fontSize: draft.fonts.body }}>{tr("Body and form preview")}</span><code style={{ fontSize: draft.fonts.code, background: draft.colors.terminal, color: '#e6edf5' }}>cargo build --release</code><span style={{ color: draft.colors.accent }}>{tr("Execution flows")}</span></div>
      {error && <div role="alert" className="notice notice-error">{error}</div>}
    </div></div><div className="modal-footer">
      <button className="button danger-text" disabled={themes.themes.length <= 1 || !themes.themes.some(t => t.id === draft.id)} title={themes.themes.length <= 1 ? tr("Keep at least one theme") : !themes.themes.some(t => t.id === draft.id) ? tr("New theme has not been saved") : tr("Delete theme")} onClick={() => { themes.remove(draft.id); setDraft(structuredClone(themes.themes.find(t => t.id !== draft.id)!)); }}>{tr("Delete theme")}</button>
      <button className="button" onClick={onClose}>{tr("Close")}</button><button className="button primary" onClick={() => { try { themes.save(draft); setError(''); } catch (e) { setError(errorText(e)); } }}>{tr("Save and apply")}</button>
    </div>
  </Modal>;
}
