import {localizeOption,usePluginText} from './localization';
import { Select } from '../../../plugin-tools/ui/Select';
import { useState } from 'react';
import type { DevToolSpacePluginSDK } from '../../../plugin-tools/index';
import { errorMessage, Modal, PathInput, Rows } from './controls';
import { validateIcon, validateMapping, validateWindowsResource, type BuildPlatform } from './model';
import type { OptionDefinition } from './options';
import { CapabilityButton } from './access';
type IconMode = 'none' | 'file' | 'exe';

export function splitMapping(value: string, platform: BuildPlatform): [string, string] {
  try { return validateMapping(value, platform); } catch { const index = Math.max(value.lastIndexOf(':'), value.lastIndexOf(';')); return index > 1 || index === 0 ? [value.slice(0, index), value.slice(index + 1)] : [value, '']; }
}
function resourceParts(value: string) { const parts = value.split(','); return [parts[0] ?? '', parts[1] ?? '', parts[2] ?? '', parts[3] ?? '']; }
export function validateOptionValues(definition: OptionDefinition, values: string[], platform: BuildPlatform) {
  for (const value of values) {
    if (!value.trim() || /\0/.test(value)) throw new Error('请填写空白项或删除该项. ');
    if (definition.kind === 'mapping') validateMapping(value, platform);
    if (definition.key === 'resource') validateWindowsResource(value);
    if (definition.key === 'icon') validateIcon(value);
  }
}
export function OptionValuesEditor({ definition, values, platform, sdk, onClose, onSave }: { definition: OptionDefinition; values: string[]; platform: BuildPlatform; sdk: DevToolSpacePluginSDK; onClose(): void; onSave(values: string[]): void }) {
  const tr=usePluginText();
  definition=localizeOption(definition,tr);

  const [draft, setDraft] = useState(values), [error, setError] = useState('');
  const [iconModes, setIconModes] = useState<IconMode[]>(values.map(value => value === 'NONE' ? 'none' : /\.(?:exe|dll),/i.test(value) ? 'exe' : 'file'));
  const addIcon = (value = '', mode: IconMode = 'file') => { setDraft(old => [...old, value]); setIconModes(old => [...old, mode]); };
  const update = (index: number, value: string) => { setDraft(old => old.map((item, i) => i === index ? value : item)); setError(''); };
  const fail = (reason: unknown) => setError(errorMessage(reason));
  const choose = async (kind: 'file' | 'directory') => { try { const path = await sdk.ui.pickPath(kind); if (path) setDraft(old => [...old, definition.kind === 'mapping' ? `${path}:.` : path]); } catch (reason) { fail(reason); } };
  const save = () => { try {
    validateOptionValues(definition, draft, platform);
    if (definition.key === 'icon') draft.forEach((value, index) => { if (iconModes[index] === 'exe') { const comma = value.lastIndexOf(','); if (comma < 1 || !value.slice(0, comma).trim() || !/^[+-]?\d+$/.test(value.slice(comma + 1))) throw new Error(tr("请填写 EXE / DLL 路径和整数图标资源 ID.")); } });
    onSave(draft);
  } catch (reason) { fail(reason); } };
  return <Modal title={tr("编辑{0}", [tr(definition.label)])} wide onClose={onClose} footer={<><span className="pi-muted" title={tr(definition.hint)}>--{definition.key} [{draft.length}]</span><button type="button" onClick={onClose}>{tr("取消")}</button><button type="button" className="primary" onClick={save}>{tr("应用")}</button></>}>
    {error && <div className="pi-alert error" role="alert">{tr(error)}</div>}
    {definition.kind === 'mapping' ? <>
      <div className="pi-mapping-head"><span>{tr("源文件 / 文件夹")}</span><span>{tr("包内目录")}</span><span /></div>
      <div className="pi-rows">{draft.map((mapping, index) => { const [source, dest] = splitMapping(mapping, platform); return <div className="pi-mapping" key={index}><PathInput label={tr("{0}源 {1}", [tr(definition.label), index + 1])} value={source} onChange={value => update(index, `${value}:${dest}`)} sdk={sdk} onError={fail} /><input aria-label={tr("{0}目标 {1}", [tr(definition.label), index + 1])} value={dest} onChange={event => update(index, `${source}:${event.target.value}`)} /><button type="button" title={tr("删除映射")} aria-label={tr("删除映射 {0}", [index + 1])} onClick={() => setDraft(old => old.filter((_, i) => i !== index))}>×</button></div>; })}</div>
      <div className="pi-actions pi-wrap"><button type="button" className="pi-add" onClick={() => setDraft(old => [...old, ':.'])}>{tr("＋ 添加映射")}</button><CapabilityButton permission="ui.dialogs" type="button" onClick={() => void choose('file')}>{tr("选择文件")}</CapabilityButton><CapabilityButton permission="ui.dialogs" type="button" onClick={() => void choose('directory')}>{tr("选择文件夹")}</CapabilityButton></div>
    </> : definition.key === 'resource' ? <>
      {draft.map((value, index) => { const parts = resourceParts(value); const change = (part: number, next: string) => { parts[part] = next; while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop(); update(index, parts.join(',')); };
        return <div className="pi-resource-row" key={index}><PathInput label={tr("资源文件 {0}", [index + 1])} value={parts[0]} onChange={next => change(0, next)} sdk={sdk} onError={fail} /><div className="pi-resource-attributes">{[tr("类型"), tr("名称"), tr("语言")].map((label, part) => <input key={part} aria-label={tr("资源{0} {1}", [tr(label), index + 1])} title={part === 0 ? tr("例如 RT_RCDATA、10 或 *") : part === 1 ? tr("资源名称或整数 ID, 可使用 *") : tr("语言 ID, 默认 0, 可使用 *")} placeholder={tr(label)} value={parts[part + 1]} onChange={event => change(part + 1, event.target.value)} />)}<button type="button" title={tr("删除资源")} onClick={() => setDraft(old => old.filter((_, i) => i !== index))}>×</button></div></div>;
      })}<button type="button" className="pi-add" onClick={() => setDraft(old => [...old, ''])}>{tr("＋ 添加资源")}</button>
    </> : definition.key === 'icon' ? <>
      {draft.map((value, index) => {
        const mode = iconModes[index] ?? 'file', comma = value.lastIndexOf(','), source = mode === 'none' ? '' : mode === 'exe' && comma >= 0 ? value.slice(0, comma) : value, resourceId = mode === 'exe' && comma >= 0 ? value.slice(comma + 1) : '0';
        return <div className="pi-icon-row" key={index}><div className="pi-actions"><Select aria-label={tr("图标来源 {0}", [index + 1])} value={mode} onChange={event => { const next = event.target.value as IconMode; setIconModes(old => old.map((item, i) => i === index ? next : item)); update(index, next === 'none' ? 'NONE' : next === 'exe' ? `${source},${resourceId}` : source); }}><option value="file">{tr("图标文件")}</option><option value="exe">{tr("EXE 资源")}</option><option value="none">{tr("系统默认")}</option></Select><span className="pi-spacer" /><button type="button" aria-label={tr("删除程序图标 {0}", [index + 1])} title={tr("删除图标")} onClick={() => { setDraft(old => old.filter((_, i) => i !== index)); setIconModes(old => old.filter((_, i) => i !== index)); }}>×</button></div>{mode !== 'none' && <div className="pi-inline-control"><PathInput label={tr("程序图标 {0}", [index + 1])} value={source} onChange={path => update(index, mode === 'exe' ? `${path},${resourceId}` : path)} sdk={sdk} onError={fail} />{mode === 'exe' && <input className="pi-icon-id" type="number" aria-label={tr("图标资源 ID {0}", [index + 1])} title={tr("EXE / DLL 内的图标资源 ID")} value={resourceId} onChange={event => update(index, `${source},${event.target.value}`)} />}</div>}</div>;
      })}<div className="pi-actions pi-wrap"><button type="button" className="pi-add" onClick={() => addIcon()}>{tr("＋ 添加程序图标")}</button><button type="button" title={tr("传入 --icon NONE, 不使用 PyInstaller 默认图标.")} onClick={() => addIcon('NONE', 'none')}>{tr("使用系统默认图标")}</button></div>
    </> : <>
      <Rows label={tr(definition.label)} values={draft} onChange={setDraft} kind={definition.path} sdk={sdk} onError={fail} />
    </>}
  </Modal>;
}
