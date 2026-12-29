import { t as tr } from "../../i18n";
import { useEffect, useRef, useState } from 'react';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { useFeedback } from '../../components/Feedback';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { api } from '../../api/client';
import type { TemplateInfo } from '../../types';
import { errorText } from '../../utils/format';
export function NewProjectDialog({ onClose, template = 'blank' }: { onClose: () => void; template?: string }) {
  const store = useWorkspace(); const { toast } = useFeedback();
  const names = new Set(store.workspace!.projects.map(p => p.name)); let initialName = tr("Untitled project"); let index = 2; while (names.has(initialName)) initialName = tr("New project {0}",[index++]);
  const [name, setName] = useState(initialName); const [kind, setKind] = useState(template); const [busy, setBusy] = useState(false);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]); const [loading, setLoading] = useState(true); const [loadError, setLoadError] = useState(''); const initial = useRef<ReturnType<typeof api.templates> | null>(null);
  useEffect(() => { let disposed = false; initial.current ??= api.templates(); initial.current.then(value => { if (!disposed) setTemplates(value); }).catch(reason => { if (!disposed) setLoadError(errorText(reason)); }).finally(() => { if (!disposed) setLoading(false); }); return () => { disposed = true; }; }, []);
  async function loadTemplates() { setLoading(true); setLoadError(''); try { setTemplates(await api.templates()); } catch (reason) { setLoadError(errorText(reason)); } finally { setLoading(false); } }
  async function create() { if (busy) return; setBusy(true); try { await store.addProject(kind, name); onClose(); } catch (error) { toast(errorText(error), true); } finally { setBusy(false); } }
  return <Modal title={tr("New project")} onClose={() => { if (!busy) onClose(); }}><form onSubmit={event => { event.preventDefault(); void create(); }}><div className="modal-body"><Field label={tr("Project name")}><input autoFocus disabled={busy} aria-label={tr("New project name")} value={name} maxLength={64} onChange={event => setName(event.target.value)} placeholder={tr("Give the project a recognizable name")} required /></Field><Field label={tr("Starting template")}>{loading && <p className="loading-copy"><span className="loading-spinner" />{tr("Loading templates…")}</p>}{loadError && <div className="notice notice-error" role="alert"><span>{loadError}</span><button type="button" className="text-button" onClick={() => void loadTemplates()}>{tr("Retry")}</button></div>}<div className="template-choices">{templates.map(item => <label className={kind === item.id ? 'chosen' : ''} key={item.id}><input type="radio" disabled={busy} name="template" checked={kind === item.id} onChange={() => setKind(item.id)} /><span><strong title={item.description}>{item.name}</strong></span></label>)}</div></Field></div><div className="modal-footer"><button type="button" className="button" disabled={busy} onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={busy || loading || !name.trim() || !templates.some(item => item.id === kind)}><Icon name="plus" size={16} />{busy ? tr("Creating…") : tr("Create project")}</button></div></form></Modal>;
}
