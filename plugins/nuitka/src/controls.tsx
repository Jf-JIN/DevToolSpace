import {usePluginText} from './localization';
import { useEffect, useRef, type ReactNode } from 'react';
import type { DevToolSpacePluginSDK } from '../../../plugin-tools/index';
import { CapabilityButton } from './access';
export const errorMessage = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  const tr=usePluginText();

  return <div className={`pi-field ${className}`}><div className="pi-field-label" title={tr(hint)}>{tr(label)}{hint && <span className="pi-hint" aria-label={tr(hint)}>ⓘ</span>}</div>{children}</div>;
}
export function PathInput({ value, onChange, label, kind = 'file', sdk, onError, placeholder = '', disabled = false, reason = '' }: { value: string; onChange(value: string): void; label: string; kind?: 'file' | 'directory'; sdk: DevToolSpacePluginSDK; onError(reason: unknown): void; placeholder?: string; disabled?: boolean; reason?: string }) {
  const tr=usePluginText();

  return <div className="pi-path" title={disabled ? reason : undefined}><input aria-label={tr(label)} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} disabled={disabled} spellCheck={false} /><CapabilityButton permission="ui.dialogs" type="button" aria-label={tr("选择{0}", [tr(label)])} title={disabled ? reason : kind === 'directory' ? tr("选择文件夹") : tr("选择文件")} disabled={disabled} onClick={() => { void sdk.ui.pickPath(kind,value).then(path => { if (path !== null) onChange(path); }).catch(onError); }}>…</CapabilityButton></div>;
}
export function Rows({ values, onChange, label, sdk, onError, kind, disabled = false }: { values: string[]; onChange(values: string[]): void; label: string; sdk: DevToolSpacePluginSDK; onError(reason: unknown): void; kind?: 'file' | 'directory'; disabled?: boolean }) {
  const tr=usePluginText();

  const update = (index: number, value: string) => onChange(values.map((item, i) => i === index ? value : item));
  return <div className="pi-rows">{values.map((value, index) => <div className="pi-row" key={index}>{kind ? <PathInput label={`${label} ${index + 1}`} value={value} onChange={v => update(index, v)} kind={kind} sdk={sdk} onError={onError} disabled={disabled} /> : <input aria-label={`${label} ${index + 1}`} value={value} disabled={disabled} onChange={event => update(index, event.target.value)} spellCheck={false} />}<button type="button" title={tr("删除{0} {1}", [tr(label), index + 1])} aria-label={tr("删除{0} {1}", [tr(label), index + 1])} disabled={disabled} onClick={() => onChange(values.filter((_, i) => i !== index))}>×</button></div>)}<button type="button" className="pi-add" disabled={disabled} onClick={() => onChange([...values, ''])}>{tr("＋ 添加{0}", [tr(label)])}</button></div>;
}
export function Modal({ title, children, footer, onClose, wide = false }: { title: string; children: ReactNode; footer?: ReactNode; onClose(): void; wide?: boolean }) {
  const tr=usePluginText();

  const modal = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    modal.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { previous?.focus(); };
  }, []);
  return <div className="pi-backdrop" onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    if (event.key === 'Tab') {
      const fields = [...(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]') ?? [])].filter(field => !field.closest('[hidden]'));
      const index = fields.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); fields[fields.length - 1]?.focus(); }
      else if (!event.shiftKey && index === fields.length - 1) { event.preventDefault(); fields[0]?.focus(); }
    }
  }}><section ref={modal} className={`pi-modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={tr(title)}><header><strong>{tr(title)}</strong><button type="button" title={tr("关闭")} aria-label={tr("关闭弹窗")} onClick={onClose}>×</button></header><div className="pi-modal-body">{children}</div>{footer && <footer>{footer}</footer>}</section></div>;
}
