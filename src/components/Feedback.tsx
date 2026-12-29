import { t as tr } from "../i18n";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from './Modal';
import { Icon } from './Icon';
type ConfirmOptions = { title: string; description: string; label?: string; danger?: boolean };
const Context = createContext<{ toast: (message: string, error?: boolean) => void; confirm: (options: ConfirmOptions) => Promise<boolean> } | null>(null);
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string; error: boolean }[]>([]);
  const [dialog, setDialog] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const toastLayer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const layer = toastLayer.current; if (!layer) return;
    if (layer.matches(':popover-open')) layer.hidePopover();
    if (toasts.length) layer.showPopover();
  }, [toasts]);
  const toast = useCallback((message: string, error = false) => {
    const id = Date.now() + Math.random(); setToasts(old => [...old.slice(-2), { id, message, error }]);
    setTimeout(() => setToasts(old => old.filter(t => t.id !== id)), error ? 9000 : 4000);
  }, []);
  const confirm = useCallback((options: ConfirmOptions) => new Promise<boolean>(resolve => { resolver.current?.(false); resolver.current = resolve; setDialog(options); }), []);
  function resolve(value: boolean) { resolver.current?.(value); resolver.current = null; setDialog(null); }
  return <Context.Provider value={{ toast, confirm }}>{children}
    <div ref={toastLayer} popover="manual" className="toasts" aria-live="polite">{toasts.map(t => <div key={t.id} role={t.error ? 'alert' : 'status'} className={`toast ${t.error ? 'toast-error' : ''}`}><Icon name={t.error ? 'warning' : 'check'} /><span>{t.message}</span><button aria-label={tr("Dismiss notification")} className="icon-button" onClick={() => setToasts(old => old.filter(item => item.id !== t.id))}><Icon name="close" size={14} /></button></div>)}</div>
    {dialog && <Modal title={dialog.title} onClose={() => resolve(false)}><div className="modal-body"><p className="dialog-description">{dialog.description}</p></div><div className="modal-footer"><button className="button" onClick={() => resolve(false)}>{tr("Cancel")}</button><button className={`button ${dialog.danger ? 'danger-button' : 'primary'}`} onClick={() => resolve(true)}>{dialog.label ?? tr("Confirm")}</button></div></Modal>}
  </Context.Provider>;
}
export function useFeedback() { const value = useContext(Context); if (!value) throw new Error('Missing FeedbackProvider'); return value; }
