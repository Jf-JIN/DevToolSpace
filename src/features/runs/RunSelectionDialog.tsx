import { t as tr } from "../../i18n";
import { useState } from 'react';
import { Modal } from '../../components/Modal';
import { Help } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import type { RunSelection, WorkProject } from '../../types';

export function RunSelectionDialog({ project, onClose, onRun }: { project: WorkProject; onClose: () => void; onRun: (selection: RunSelection) => void }) {
  const available = project.flows.filter(flow => flow.enable && flow.steps.some(step => step.enabled));
  const [selected, setSelected] = useState(available.map(flow => flow.flow_id));
  const [dependencies, setDependencies] = useState(true);
  return <Modal title={tr("Choose flows to run")} onClose={onClose} wide><div className="modal-body"><div className="selection-project">{project.name}<Help text={tr("Selected flows share one run, scheduled by dependencies and concurrency limits. The run page provides flow tabs.")} /></div>
    <div className="section-toolbar"><strong>{tr("Selected")}{selected.length} / {available.length} {tr("flows")}</strong><button className="text-button" onClick={() => setSelected(selected.length === available.length ? [] : available.map(flow => flow.flow_id))}>{selected.length === available.length ? tr("Deselect all") : tr("Select all executable flows")}</button></div>
    <div className="flow-run-options">{project.flows.map(flow => { const disabled = !available.some(item => item.flow_id === flow.flow_id); return <label key={flow.flow_id} className={disabled ? 'unavailable' : ''}><input type="checkbox" disabled={disabled} checked={selected.includes(flow.flow_id)} onChange={event => setSelected(old => event.target.checked ? [...old, flow.flow_id] : old.filter(id => id !== flow.flow_id))} /><span><strong>{flow.name}</strong><small>{flow.steps.filter(step => step.enabled).length} {tr("enabled steps")}{!flow.enable ? tr(" · Flow disabled") : !flow.steps.length ? tr(" · No steps") : ''}</small></span><Icon name="link" /></label>; })}</div>
    <label className="checkbox-row"><input type="checkbox" checked={dependencies} onChange={event => setDependencies(event.target.checked)} /><span>{tr("Include prerequisites")}<Help text={tr("Include prerequisite steps and flows automatically. Otherwise run only selected flows.")} /></span></label>
  </div><div className="modal-footer"><button className="button" onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={!selected.length} onClick={() => { onRun({ kind: 'flows', projectId: project.project_id, flowIds: selected, includeDependencies: dependencies }); onClose(); }}><Icon name="play" size={17} />{tr("Preview selection")}{selected.length} {tr("flows")}</button></div></Modal>;
}
