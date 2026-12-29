import { t as tr } from "../../i18n";
import { Select } from '../../components/Select';
import { useState } from 'react';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Field, Help } from '../../components/Fields';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { ExecutionTargets } from '../servers/ExecutionTargets';
import { selectedTargets } from '../../utils/execution-groups';
import type { TargetSelection, WorkStep } from '../../types';
import { errorText } from '../../utils/format';
export function CopyStepDialog({ step, onClose }: { step: WorkStep; onClose: () => void }) {
  const store = useWorkspace(); const source = store.project!;
  const [projectId, setProjectId] = useState(source.project_id); const project = store.workspace!.projects.find(p => p.project_id === projectId)!;
  const [flowId, setFlowId] = useState(store.flow?.flow_id ?? ''); const flow = project.flows.find(f => f.flow_id === flowId) ?? project.flows[0];
  const [targets, setTargets] = useState<TargetSelection>({ mode: 'inherit' });
  const [copyVariables, setCopyVariables] = useState(true); const [overwrite, setOverwrite] = useState(false); const [dependencies, setDependencies] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const conflicts = Object.keys(source.variables).filter(key => key in project.variables && source.variables[key] !== project.variables[key]);
  return <Modal title={tr("Copy step to")} onClose={() => { if (!busy) onClose(); }}><div className="modal-body"><Field label={tr("Projects")}><Select aria-label={tr("Copy to project")} value={projectId} onChange={e => { setProjectId(e.target.value); setTargets({ mode: 'inherit' }); }}>{store.workspace!.projects.map(p => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}</Select></Field><Field label={tr("Flows")}><Select aria-label={tr("Copy to flow")} value={flow?.flow_id ?? ''} onChange={e => { setFlowId(e.target.value); setTargets({ mode: 'inherit' }); }}>{project.flows.map(f => <option key={f.flow_id} value={f.flow_id}>{f.name}</option>)}</Select></Field><ExecutionTargets project={project} value={targets} inherited={selectedTargets(flow?.targets, project.ssh_bindings.map(b => b.binding_id))} onChange={setTargets} />{projectId === source.project_id ? <label className="checkbox-row"><input type="checkbox" checked={dependencies} onChange={e => setDependencies(e.target.checked)} />{tr("Keep prerequisites")}</label> : <><label className="checkbox-row"><input type="checkbox" checked={copyVariables} onChange={e => setCopyVariables(e.target.checked)} />{tr("Copy project variables")}<Help text={tr("Missing project variables are added to the target. Referenced environment sets are copied and apply only to copied steps.")} /></label>{copyVariables && conflicts.length > 0 && <label className="checkbox-row"><input type="checkbox" checked={overwrite} onChange={e => setOverwrite(e.target.checked)} />{tr("Overwrite conflicting variables")}<Help text={tr("Keep target project values by default. Conflicting variables: {0}",[conflicts.join('、')])} /></label>}</>}{error && <div role="alert" className="notice notice-error">{error}</div>}</div><div className="modal-footer"><button className="button" disabled={busy} onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={busy || !flow || (targets.mode === 'selected' && !targets.bindingIds.length)} onClick={async () => { setBusy(true); setError(''); try { const result = await api.copyStepTo(store.workspace!, source.project_id, step.step_id, { projectId, flowId: flow!.flow_id, targets, copyVariables, overwriteVariables: overwrite, keepDependencies: dependencies }); store.update(w => { w.projects = result.workspace.projects; }); onClose(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } }}>{busy ? tr("Copying…") : tr("Copy to this flow")}</button></div></Modal>;
}
