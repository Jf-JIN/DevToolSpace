import { t as tr } from "../../i18n";
import { Select } from '../../components/Select';
import { useMemo, useState } from 'react';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Field, Help } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { useFeedback } from '../../components/Feedback';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { importPackage, parsePackage, type ExchangePackage, type ExchangeRequest } from '../../utils/exchange';
import { ExportDialog } from './ExportDialog';
import { errorText } from '../../utils/format';
const labels = { project: '项目', flow: '流程', step: '步骤' };
export function ExchangeDialog({ request, onClose }: { request: ExchangeRequest; onClose: () => void }) {
  return request.direction === 'import' ? <ImportDialog request={request} onClose={onClose} /> : <ExportDialog request={request} onClose={onClose} />;
}
function ImportDialog({ request, onClose }: { request: ExchangeRequest; onClose: () => void }) {
  const store = useWorkspace(); const { toast } = useFeedback();
  const [pack, setPack] = useState<ExchangePackage | null>(null); const [filename, setFilename] = useState(''); const [text, setText] = useState('');
  const [pid, setPid] = useState(request.projectId ?? store.projectId ?? store.workspace!.projects[0]?.project_id ?? '');
  const project = store.workspace!.projects.find(p => p.project_id === pid);
  const [fid, setFid] = useState(request.flowId ?? store.flowId ?? project?.flows[0]?.flow_id ?? ''); const flow = project?.flows.find(f => f.flow_id === fid) ?? project?.flows[0];
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  function parse(value: string) { setError(''); try { setPack(parsePackage(value)); } catch (reason) { setPack(null); setError(errorText(reason)); } }
  async function pick() { setBusy(true); setError(''); try { const file = await api.readText(); if (file) { setFilename(file.path); setText(file.contents); parse(file.contents); } } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); } }
  const preview = useMemo(() => { if (!pack) return null; try { return { result: importPackage(store.workspace!, pack, { projectId: pid, flowId: flow?.flow_id }), error: '' }; } catch (reason) { return { error: errorText(reason) }; } }, [pack, store.workspace, pid, flow?.flow_id]);
  return <Modal title={tr("Import {0}",[pack ? tr(labels[pack.kind]) : tr(labels[request.kind])])} onClose={() => { if (!busy) onClose(); }} wide><div className="modal-body exchange-body"><div className="section-toolbar"><button className="button" disabled={busy} onClick={() => void pick()}><Icon name="folder" size={15} />{busy ? tr("Reading…") : tr("Select configuration file")}</button><span className="muted ellipsis" title={filename}>{filename.split(/[\\/]/).pop()}</span><Help text={tr("Import creates new IDs and names without overwriting existing projects, flows or steps. Conflicting variables retain target values. Save after importing.")} /></div><details><summary>{tr("Paste JSON")}</summary><textarea className="exchange-paste" aria-label={tr("Paste configuration package")} value={text} onChange={e => { setText(e.target.value); setPack(null); }} /><button className="button small" onClick={() => parse(text)}>{tr("Validate configuration")}</button></details>{pack && <><div className="import-project-list">{pack.workspace.projects.map(p => <div key={p.project_id}><Icon name="projects" /><strong>{p.name}</strong><span className="muted">{p.flows.length} {tr("Flows /")}{p.flows.reduce((n, f) => n + f.steps.length, 0)} {tr("Steps")}</span></div>)}</div>{pack.kind !== 'project' && <div className="exchange-controls"><Field label={tr("Target project")}><Select aria-label={tr("Target project for import")} value={pid} onChange={e => setPid(e.target.value)}>{store.workspace!.projects.map(p => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}</Select></Field>{pack.kind === 'step' && <Field label={tr("Target flow")}><Select aria-label={tr("Target flow for import")} value={flow?.flow_id ?? ''} onChange={e => setFid(e.target.value)}>{project?.flows.map(f => <option key={f.flow_id} value={f.flow_id}>{f.name}</option>)}</Select></Field>}</div>}{preview?.result?.notices.length ? <details open><summary>{tr("Variable conflicts [")}{preview.result.notices.length}]</summary>{preview.result.notices.map((text, i) => <p className="muted" key={i}>{text}</p>)}</details> : null}<div className="exchange-import-summary">{pack.kind === 'project' ? tr("New project") : tr("Load into “{0}”",[pack.kind === 'flow' ? project?.name : flow?.name])} · {pack.workspace.projects.flatMap(p => p.flows.flatMap(f => f.steps)).length} {tr("steps")}</div></>}{(error || preview?.error) && <div className="notice notice-error" role="alert">{error || preview?.error}</div>}</div><div className="modal-footer"><button className="button" disabled={busy} onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={!preview?.result || busy} onClick={() => { const result = preview!.result!; store.replaceDraft(result.workspace); store.selectProject(result.projectId, result.flowId); toast(tr("Loaded into editor")); onClose(); }}>{tr("Confirm import")}</button></div></Modal>;
}
