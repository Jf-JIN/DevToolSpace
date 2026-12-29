import { t as tr } from "../i18n";
import { useState, type ReactNode } from 'react';
import { api } from '../api/client';
import { errorText } from '../utils/format';
import { useFeedback } from './Feedback';
import { Icon } from './Icon';
export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <div className={`field ${className}`}><div className="field-label">{label}{hint && <Help text={hint} />}</div>{children}</div>;
}
export function PathInput({ label, value, onChange, kind = 'directory', placeholder = '', filename, pathVariables, baseDir }: { label: string; value: string; onChange: (value: string) => void; kind?: 'file' | 'directory'; placeholder?: string; filename?: string; pathVariables?:Record<string,string>; baseDir?:string }) {
  const { toast } = useFeedback(); const [busy, setBusy] = useState(false);
  async function pick() { setBusy(true); try { let path=value;for(let depth=0;depth<16;depth++){const next=path.replace(/\$\$\{[^}]+\}|\$\{([^}]+)\}/g,(token,key)=>key?pathVariables?.[key]??token:token);if(next===path)break;path=next;}if(path&&baseDir&&!/^(?:[A-Za-z]:[\\/]|\\\\|\/|\$\{)/.test(path))path=baseDir.replace(/[\\/]$/,'')+'/'+path;const result = await api.pickPath(kind, path || filename); if (result !== null) onChange(result); } catch (error) { toast(errorText(error), true); } finally { setBusy(false); } }
  return <div className="input-with-button"><input aria-label={label} value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} /><button className="icon-button" disabled={busy} title={tr("Select {0}",[kind === 'file' ? '文件' : '目录'])} aria-label={tr("Select {0}",[label])} onClick={() => void pick()}><Icon name={busy ? 'history' : 'folder'} /></button></div>;
}
export function EmptyState({ icon = 'projects', title, description, children }: { icon?: Parameters<typeof Icon>[0]['name']; title: string; description: string; children?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Icon name={icon} size={24} /></div><h3>{title}{description && <Help text={description} />}</h3>{children}</div>;
}
export function Help({ text }: { text: string }) { return <span className="help-tooltip" tabIndex={0} title={text} aria-label={text}><Icon name="info" size={13} /></span>; }
