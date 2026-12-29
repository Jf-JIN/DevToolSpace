import {usePluginText} from './localization';
import { Select } from '../../../plugin-tools/ui/Select';
import { useEffect, useRef, useState } from 'react';
import type { DevToolSpacePluginSDK } from '../../../plugin-tools/index';
import { errorMessage, Field, Modal } from './controls';
import { CapabilityButton } from './access';
import { formatVersionResource, newVersionResource, parseVersionResource, VERSION_STRING_KEYS, type VersionResource } from './version-resource';

export function VersionEditor({ sdk, name, onClose, onUse }: { sdk: DevToolSpacePluginSDK; name: string; onClose(): void; onUse(path: string): void }) {
  const tr=usePluginText();

  const [resource, setResource] = useState(() => newVersionResource(name)), [selected, setSelected] = useState(0);
  const [page, setPage] = useState<'strings' | 'fixed' | 'preview'>('strings'), [error, setError] = useState(''), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  const alive = useRef(true), changed = useRef(false);
  useEffect(() => {
    alive.current = true;
    void sdk.storage.get('pyinstaller.versionResource').then(value => {
      if (!alive.current || changed.current || !value) return;
      try { formatVersionResource(value as VersionResource); setResource(value as VersionResource); } catch { /* Start with an editable default if an old draft is invalid. */ }
    }).catch(() => {}).finally(() => { if (alive.current) setLoaded(true); });
    return () => { alive.current = false; };
  }, [sdk]);
  const update = (fn: (value: VersionResource) => void) => { changed.current = true; setResource(old => { const next = structuredClone(old); fn(next); return next; }); setError(''); };
  let contents = '', invalid = '';
  try { contents = formatVersionResource(resource); } catch (reason) { invalid = errorMessage(reason); }
  const table = resource.tables[selected];
  const act = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (reason) { if (alive.current) setError(errorMessage(reason)); } finally { if (alive.current) setBusy(false); } };
  const save = () => void act(async () => {
    const snapshot = structuredClone(resource), text = formatVersionResource(snapshot);
    const path = await sdk.ui.saveText(text, `${name.replace(/[\\/:*?"<>|]/g, '_') || 'app'}-version.txt`);
    if (path && alive.current) {
      // Saving the file succeeds even when private storage was not granted.
      await sdk.storage.set('pyinstaller.versionResource', snapshot).catch(() => {});
      if (alive.current) onUse(path);
    }
  });
  return <Modal title={tr("Windows 版本信息")} wide onClose={onClose} footer={<>
    <span className="pi-muted" role={invalid ? 'status' : undefined}>{tr(invalid)}</span>
    <button type="button" onClick={onClose} disabled={busy}>{tr("取消")}</button>
    <CapabilityButton permission="ui.dialogs" type="button" className="primary" disabled={Boolean(busy || invalid || !loaded)} title={invalid || undefined} onClick={save}>{busy ? tr("处理中…") : tr("保存文件并使用")}</CapabilityButton>
  </>}>
    <div className="pi-actions"><div className="pi-segment" aria-label={tr("版本编辑分类")}>{([['strings', tr("文件属性")], ['fixed', tr("固定信息")], ['preview', tr("资源预览")]] as const).map(([key, title]) => <button type="button" key={key} className={page === key ? 'selected' : ''} onClick={() => setPage(key)}>{tr(title)}</button>)}</div><span className="pi-spacer" />
      <CapabilityButton permission="ui.dialogs" type="button" disabled={busy} title={tr("读取标准 VSVersionInfo 文本; 仅解析数据, 不执行 Python.")} onClick={() => void act(async () => { const file = await sdk.ui.readText(); if (file && alive.current) { const next = parseVersionResource(file.contents); changed.current = true; setResource(next); setSelected(0); } })}>{tr("打开版本文件")}</CapabilityButton>
    </div>
    {error && <div role="alert" className="pi-alert error">{tr(error)}</div>}
    {page === 'strings' && <>
      <div className="pi-grid"><Field label={tr("文件版本")} hint={tr("四段整数, 每段 0–65535.")}><input aria-label={tr("文件版本")} value={resource.fileVersion} onChange={event => update(value => { value.fileVersion = event.target.value; })} /></Field><Field label={tr("产品版本")}><input aria-label={tr("产品版本")} value={resource.productVersion} onChange={event => update(value => { value.productVersion = event.target.value; })} /></Field></div>
      <div className="pi-actions pi-wrap"><Select aria-label={tr("版本语言表")} value={selected} onChange={event => setSelected(Number(event.target.value))}>{resource.tables.map((row, index) => <option value={index} key={index}>{row.language} / {row.codepage}</option>)}</Select>
        <button type="button" disabled={resource.tables.length >= 32} onClick={() => { update(value => { value.tables.push({ language: '0409', codepage: '04B0', strings: structuredClone(table.strings) }); }); setSelected(resource.tables.length); }}>{tr("添加语言")}</button>
        <button type="button" disabled={resource.tables.length <= 1} title={resource.tables.length <= 1 ? tr("至少保留一个语言表") : undefined} onClick={() => { update(value => { value.tables.splice(selected, 1); }); setSelected(Math.max(0, selected - 1)); }}>{tr("删除语言")}</button>
        <button type="button" title={tr("将固定版本号写入当前语言表的 FileVersion 和 ProductVersion.")} onClick={() => update(value => { for (const [key, text] of [['FileVersion', value.fileVersion], ['ProductVersion', value.productVersion]]) { const row = value.tables[selected].strings.find(item => item.key === key); if (row) row.value = text; else value.tables[selected].strings.push({ key, value: text }); } })}>{tr("同步版本号")}</button>
      </div>
      <div className="pi-grid"><Field label={tr("语言 ID")} hint={tr("四位十六进制: 简体中文 0804, 英语(美国)0409.")}><input aria-label={tr("版本语言 ID")} value={table.language} list="pi-version-languages" onChange={event => update(value => { value.tables[selected].language = event.target.value; })} /><datalist id="pi-version-languages"><option value="0804">{tr("简体中文")}</option><option value="0409">English (US)</option><option value="0404">{tr("繁體中文")}</option><option value="0411">{tr("日本語")}</option></datalist></Field><Field label={tr("代码页")} hint={tr("四位十六进制: Unicode 04B0, 简体中文 03A8.")}><input aria-label={tr("版本代码页")} value={table.codepage} onChange={event => update(value => { value.tables[selected].codepage = event.target.value; })} /></Field></div>
      <div className="pi-version-strings">{table.strings.map((row, index) => <div className="pi-version-string" key={index}><input aria-label={tr("版本字段 {0}", [index + 1])} list="pi-version-keys" value={row.key} onChange={event => update(value => { value.tables[selected].strings[index].key = event.target.value; })} /><input aria-label={tr("版本内容 {0}", [index + 1])} value={row.value} onChange={event => update(value => { value.tables[selected].strings[index].value = event.target.value; })} /><button type="button" aria-label={tr("删除版本字段 {0}", [index + 1])} title={tr("删除字段")} onClick={() => update(value => { value.tables[selected].strings.splice(index, 1); })}>×</button></div>)}</div>
      <datalist id="pi-version-keys">{VERSION_STRING_KEYS.map(key => <option key={key} value={key} />)}</datalist>
      <button type="button" className="pi-add" disabled={table.strings.length >= 64} onClick={() => update(value => { value.tables[selected].strings.push({ key: '', value: '' }); })}>{tr("＋ 添加版本字段")}</button>
    </>}
    {page === 'fixed' && <div className="pi-grid">{([['mask', tr("标记掩码"), tr("一般为 0x3f.")], ['flags', tr("文件标记"), tr("DEBUG=1, PRERELEASE=2, PATCHED=4, PRIVATEBUILD=8, SPECIALBUILD=32; 可按位相加.")], ['os', tr("目标操作系统"), tr("NT / Win32 通常为 0x40004.")], ['type', tr("文件类型"), tr("应用=1, DLL=2, 驱动=3, 字体=4, 静态库=7.")], ['subtype', tr("文件子类型"), tr("应用 / DLL 通常为 0; 驱动、字体按 Windows 版本资源定义填写.")]] as const).map(([key, label, hint]) => <Field label={tr(label)} hint={tr(hint)} key={key}><input aria-label={tr(label)} value={resource[key]} onChange={event => update(value => { value[key] = event.target.value; })} /></Field>)}{resource.date.map((part, index) => <Field key={index} label={tr("文件日期 {0}", [tr(index === 0 ? 'High word' : 'Low word')])} hint={tr("32 位无符号整数; 未指定时间时使用 0.")}><input aria-label={tr("文件日期 {0}", [index])} value={part} onChange={event => update(value => { value.date[index] = event.target.value; })} /></Field>)}</div>}
    {page === 'preview' && <pre className="pi-code pi-version-preview" aria-label={tr("版本资源预览")}>{contents || tr(invalid)}</pre>}
  </Modal>;
}
