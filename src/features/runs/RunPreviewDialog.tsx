import { t as tr } from "../../i18n";
import { useState } from 'react';
import type { RunPreview } from '../../types';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { Modal } from '../../components/Modal';
import { Field, Help } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { STEP_ICON, STEP_LABEL } from '../../constants/ui';
import { errorText } from '../../utils/format';
export function RunPreviewDialog({ preview, onClose }: { preview: RunPreview; onClose: () => void }) {
  const { startRun } = useWorkspace(); const [confirmations, setConfirmations] = useState<Record<string, string>>({}); const [starting, setStarting] = useState(false); const [error, setError] = useState('');
  const ready = preview.required_confirmations.every(name => confirmations[name] === name);
  const flowCount = new Set(Object.values(preview.plan.steps).map(step => step.flow_id)).size;
  const scope = preview.replay ? tr("Run again using this run's configuration snapshot") : preview.selection?.kind === 'step' ? tr("Single step · {0}",[preview.selection.includeDependencies ? '包含前置依赖' : '仅执行所选步骤']) : preview.selection?.kind === 'flows' ? tr("Selected flows · {0}",[preview.selection.includeDependencies ? '包含前置依赖' : '仅执行所选流程']) : tr("All enabled flows in selected projects");
  async function start() { if (starting) return; setStarting(true); setError(''); try { await startRun(preview, Object.values(confirmations)); onClose(); } catch (reason) { setError(errorText(reason)); } finally { setStarting(false); } }
  return <Modal title={tr("Preview execution")} onClose={() => { if (!starting) onClose(); }} wide><div className="modal-body preview-body"><div className="preview-summary"><div><span>{tr("Projects")}</span><strong>{preview.plan.projects.map(p => p.name).join('、')}</strong></div><div><span>{tr("Logical steps")}</span><strong>{preview.plan.order.length}</strong></div><div><span>{tr("Actual tasks")}</span><strong>{Object.values(preview.plan.units).filter(t => t.source_steps.some(s => !preview.plan.steps[s].scope_skipped)).length}</strong></div></div>
    <div className="preview-scope"><span>{flowCount} {tr("flows")}</span><Help text={scope} /></div>
    <div className="preview-steps">{preview.plan.order.map((id, index) => {
      const logical = preview.plan.steps[id]; const task = preview.plan.units[preview.plan.work_to_task[id]]; const body = task.config.body;
      const binding = 'binding_id' in body.config ? preview.plan.bindings[body.config.binding_id] : null;
      return <details key={id}><summary><span className="step-number">{String(index + 1).padStart(2, '0')}</span><Icon name={STEP_ICON[body.type]} /><span className="preview-step-name"><strong>{logical.name}</strong><small>{logical.flow_name}{logical.server_name ? ' / ' + logical.server_name : ''}{logical.scope_skipped ? tr(" · Skipped") : ''} · {tr(STEP_LABEL[body.type])} · {binding ? `${binding.config.username}@${binding.config.host}` : tr("This computer")}</small></span>{task.source_steps.length > 1 && <span className="shared-badge">{tr("Shared ×")}{task.source_steps.length}</span>}<Icon name="chevron" size={15} /></summary><div className="preview-step-detail"><pre>{'command' in body.config ? body.config.command : `${body.config.local_path}\n${body.type === 'Upload' ? '→' : '←'} ${body.config.remote_path}`}</pre><p title={'command' in body.config ? tr("Environment variables: {0}",[Object.keys(body.config.execution_env ?? {}).join('、') || '无']) : undefined}>{tr("Prerequisite steps:")}{(preview.plan.gates?.[id] ?? [{ mode: 'all', step_ids: preview.plan.dependencies[id] }]).map(g => `${g.mode === 'any' ? tr("Any") : tr("All")}: ${g.step_ids.map(dep => preview.plan.steps[dep].name).join('、')}`).join('; ') || tr("None")} {tr("· Timeout")}{task.config.policy.timeout === 0 ? tr("Unlimited") : task.config.policy.timeout + "s"} {tr("· Maximum retries")}{task.config.policy.max_retries} {tr("times")}</p></div></details>;
    })}</div>
    {preview.required_confirmations.map(name => <Field label={tr("Protected environment: enter “{0}” to confirm",[name])} key={name}><input aria-label={tr("Confirm environment {0}",[name])} autoComplete="off" value={confirmations[name] ?? ''} onChange={event => setConfirmations(old => ({ ...old, [name]: event.target.value }))} placeholder={name} /></Field>)}
    {error && <div className="notice notice-error" role="alert"><Icon name="warning" size={16} /><span>{error}</span></div>}
  </div><div className="modal-footer"><span className="muted">{preview.draft ? tr("Current unsaved configuration") : tr("Configuration revision {0}",[preview.revision])}</span><button className="button" disabled={starting} onClick={onClose}>{tr("Back to editing")}</button><button className="button primary" disabled={!ready || starting} onClick={() => void start()}><Icon name="play" size={15} />{starting ? tr("Starting…") : tr("Start run")}</button></div></Modal>;
}
