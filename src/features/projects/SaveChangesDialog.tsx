import { t as tr } from "../../i18n";
import { useState } from 'react';
import { Modal } from '../../components/Modal';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { CHANGE_LABEL } from '../../utils/workspace-changes';
import { errorText } from '../../utils/format';
export function SaveChangesDialog({ onClose, afterSave }: { onClose: () => void; afterSave?: () => Promise<void> }) {
  const store = useWorkspace();
  const [selected, setSelected] = useState(() => store.changes.filter(c => !store.projectId || !c.projectId || c.projectId === store.projectId).map(c => c.key));
  const [error, setError] = useState('');
  const keys = selected.filter(key => store.changes.some(c => c.key === key));
  async function save() { setError(''); try { await store.save(keys); if (afterSave) await afterSave(); onClose(); } catch (reason) { setError(errorText(reason)); } }
  return <Modal title={tr("Choose changes to save")} onClose={() => { if (!store.saving) onClose(); }} wide><div className="modal-body"><div className="section-toolbar"><label className="checkbox-row"><input type="checkbox" aria-label={tr("Save all changes")} checked={keys.length === store.changes.length} ref={el => { if (el) el.indeterminate = keys.length > 0 && keys.length < store.changes.length; }} onChange={e => setSelected(e.target.checked ? store.changes.map(c => c.key) : [])} />{tr("All [")}{store.changes.length}]</label><span className="muted">{tr("Selected")}{keys.length}</span></div><div className="change-list">{store.changes.map(change => <label className="change-row" key={change.key}><input type="checkbox" checked={keys.includes(change.key)} disabled={store.saving} onChange={e => setSelected(old => e.target.checked ? [...old, change.key] : old.filter(key => key !== change.key))} /><span className="change-kind">{tr(CHANGE_LABEL[change.kind])}</span><span className="change-name"><strong>{change.name}</strong>{change.projectId && <small>{store.workspace?.projects.find(p => p.project_id === change.projectId)?.name ?? tr("Project deleted")}{change.flowId && change.kind === 'step' ? ' / ' + (store.workspace?.projects.flatMap(p => p.flows).find(f => f.flow_id === change.flowId)?.name ?? '') : ''}</small>}</span><span className={change.operation === '删除' ? 'danger-text' : 'muted'}>{tr(change.operation)}</span></label>)}</div>{error && <div className="notice notice-error" role="alert">{error}</div>}</div><div className="modal-footer"><button className="button" disabled={store.saving} onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={!keys.length || store.saving} onClick={() => void save()}>{store.saving ? tr("Saving changes…") : tr("Confirm save [{0}]",[keys.length])}</button></div></Modal>;
}
