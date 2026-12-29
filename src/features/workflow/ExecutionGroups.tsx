import { t as tr } from "../../i18n";
import { sortDragProps, moveToTarget } from '../../utils/drag-order';
import { useState, type ReactNode } from 'react';
import { Modal } from '../../components/Modal';
import { Field, Help } from '../../components/Fields';
import { Icon, type IconName } from '../../components/Icon';
import type { ExecutionGroup, WorkFlow, WorkStep } from '../../types';
import { GROUP_HINT, GROUP_LABEL } from '../../utils/execution-groups';
import { applyGroup, dissolveGroup, visibleGroups } from '../../utils/group-editor';
import { previewId as id } from '../../utils/id';
const modes = ['sequence', 'parallel-all', 'parallel-any'] as const;
export const GROUP_ICON: Record<ExecutionGroup['mode'], IconName> = { sequence: 'sequence', 'parallel-all': 'parallel', 'parallel-any': 'race' };

export function GroupModeDiagram({ mode }: { mode: ExecutionGroup['mode'] }) {
  return <svg className={`group-mode-diagram diagram-${mode}`} viewBox="0 0 180 78" aria-hidden="true">
    {mode === 'sequence' ? <><path d="M8 39h18m28 0h18m28 0h18m28 0h24m-5-4 5 4-5 4" />{[26, 72, 118].map((x, i) => <g key={x}><rect x={x} y="26" width="28" height="26" rx="4" /><text x={x + 14} y="43">{i + 1}</text></g>)}</> : <>
      <path d="M8 39h17V13h25m-25 26h25m-25 0v26h25" />
      {[3, 29, 55].map((y, i) => <g key={y} className={mode === 'parallel-any' && i ? 'continuing-branch' : ''}><rect x="50" y={y} width="36" height="20" rx="4" /><text x="68" y={y + 14}>{i + 1}</text></g>)}
      {mode === 'parallel-all' ? <><path d="M86 13h31v26m-31 0h31m-31 26h31V39m0 0h12m5-18v36m5-36v36m0-18h31m-5-4 5 4-5 4" /></> : <><path d="M86 13h30v26h54m-5-4 5 4-5 4" /><path className="continuing-branch" d="M86 39h18v20h66m-84 6h84" /><circle className="continuing-branch" cx="173" cy="59" r="2" /><circle className="continuing-branch" cx="173" cy="65" r="2" /></>}
    </>}
  </svg>;
}
export function GroupModePicker({ mode, onChange, name, diagrams = false }: { mode: ExecutionGroup['mode']; onChange: (mode: ExecutionGroup['mode']) => void; name: string; diagrams?: boolean }) {
  return <div className={diagrams ? 'group-mode-cards' : 'group-mode-switch'} role="radiogroup" aria-label={tr("Execution mode of {0}",[name])}>{modes.map(value => <button key={value} type="button" role="radio" aria-checked={mode === value} title={tr(GROUP_HINT[value])} className={mode === value ? 'active' : ''} onClick={() => onChange(value)}>{diagrams ? <GroupModeDiagram mode={value} /> : <Icon name={GROUP_ICON[value]} size={13} />}<span>{diagrams ? tr(GROUP_LABEL[value]) : value === 'sequence' ? tr("Sequential") : tr(GROUP_LABEL[value])}</span>{diagrams && <small>{value === 'sequence' ? '1 → 2 → 3' : value === 'parallel-all' ? tr("All completed") : tr("Any completed")}</small>}</button>)}</div>;
}
export function GroupedSteps({ flow, renderStep, editGroup, moveGroup, changeMode, checkedIds, onCheck, reorder }: {
  reorder: (source: string, target: string) => void; flow: WorkFlow; renderStep: (step: WorkStep, index: number) => ReactNode; editGroup: (group: ExecutionGroup) => void; moveGroup: (id: string, direction: number) => void;
  changeMode: (id: string, mode: ExecutionGroup['mode']) => void; checkedIds: string[]; onCheck: (ids: string[], checked: boolean) => void;
}) {
  const sections = visibleGroups(flow); let number = 0;
  return <>{sections.map((group, index) => <section key={group.id} data-group-mode={group.mode} className={`execution-group group-${group.mode} ${group.implicit ? 'implicit-group' : ''}`} aria-label={`${group.name} · ${tr(GROUP_LABEL[group.mode])}`}>
    <div className="execution-group-heading" {...sortDragProps(`group:${flow.flow_id}`,group.id,reorder)}><input type="checkbox" aria-label={tr("Select entire group {0}",[group.name])} checked={group.step_ids.every(id => checkedIds.includes(id))} ref={el => { if (el) el.indeterminate = group.step_ids.some(id => checkedIds.includes(id)) && !group.step_ids.every(id => checkedIds.includes(id)); }} onChange={e => onCheck(group.step_ids, e.target.checked)} />
      <button className="group-title" title={group.implicit ? tr("Based on existing prerequisites. Edit name and members; changing mode saves an execution group.") : tr("Edit group name and members")} onClick={() => editGroup(group)}><Icon name={GROUP_ICON[group.mode]} size={14} /><strong>{group.name}</strong><small>{group.step_ids.length}</small></button>
      <button className="icon-button" disabled={index === 0} title={tr("Move group up")} aria-label={tr("Move group {0} up",[group.name])} onClick={() => moveGroup(group.id, -1)}><Icon name="up" size={13} /></button><button className="icon-button" disabled={index === sections.length - 1} title={tr("Move group down")} aria-label={tr("Move group {0} down",[group.name])} onClick={() => moveGroup(group.id, 1)}><Icon name="down" size={13} /></button><button className="icon-button" title={tr("Edit execution group name and members")} aria-label={tr("Edit execution group {0}",[group.name])} onClick={() => editGroup(group)}><Icon name="edit" size={13} /></button>
    </div><GroupModePicker name={group.name} mode={group.mode} onChange={mode => changeMode(group.id, mode)} />
    <div className="execution-group-body">{group.step_ids.map(member => { const step = flow.steps.find(s => s.step_id === member); return step ? <div className="execution-group-member" key={member}>{renderStep(step, number++)}</div> : null; })}</div>
    <div className="group-transition" title={tr(GROUP_HINT[group.mode])}><Icon name={group.mode === 'sequence' ? 'down' : group.mode === 'parallel-all' ? 'merge' : 'race'} size={15} /><span>{group.mode === 'sequence' ? tr("Run sequentially") : group.mode === 'parallel-all' ? tr("Continue after all finish") : tr("Continue when any finishes")}</span>{group.mode === 'parallel-any' && <i className="continuing-mark" aria-label={tr("Other steps continue running")} />}</div>
  </section>)}</>;
}
export function ExecutionGroupDialog({ flow, group, selectedIds = [], onChange, onClose }: { flow: WorkFlow; group?: ExecutionGroup; selectedIds?: string[]; onChange: (edit: (flow: WorkFlow) => void) => void; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? tr("Execution group {0}",[visibleGroups(flow).length + 1]));
  const [mode, setMode] = useState<ExecutionGroup['mode']>(group?.mode ?? 'parallel-all');
  const order = visibleGroups(flow).flatMap(g => g.step_ids);
  const [members, setMembers] = useState(group?.step_ids ?? order.filter(id => selectedIds.includes(id)));
  const ordered = members.filter(id => flow.steps.some(s => s.step_id === id));
  function commit() { onChange(f => applyGroup(f, { id: group?.id ?? id(), name: name.trim(), mode, step_ids: ordered }, group?.id)); onClose(); }
  function move(member: string, direction: number) { setMembers(old => { const next = [...old]; const index = next.indexOf(member); [next[index], next[index + direction]] = [next[index + direction], next[index]]; return next; }); }
  return <Modal title={group ? tr("Edit execution group") : tr("Step grouping")} onClose={onClose} wide><div className="modal-body group-editor-body"><Field className="inline-field" label={tr("Group name")}><input aria-label={tr("Execution group name")} value={name} maxLength={64} onChange={e => setName(e.target.value)} /></Field>
    <GroupModePicker name="执行组" mode={mode} onChange={setMode} diagrams />
    <div className="group-members-heading"><strong>{tr("Group members")}</strong><span className="muted">{ordered.length} / {flow.steps.length}</span><Help text={tr("Select members and reorder within the group. Execution groups define ordering and barriers; cross-flow prerequisites remain.")} /></div>
    <div className="group-member-list">{order.map(member => { const step = flow.steps.find(s => s.step_id === member)!; const owner = visibleGroups(flow).find(g => g.id !== group?.id && g.step_ids.includes(member)); return <label key={member} className="checkbox-row" title={owner ? tr("Move into this group when selected; currently in “{0}”",[owner.name]) : undefined}><input type="checkbox" checked={ordered.includes(member)} onChange={e => setMembers(old => e.target.checked ? [...old, member] : old.filter(id => id !== member))} /><span>{step.name}</span></label>; })}</div>
    <div className="group-member-order">{ordered.map((member, index) => <div key={member} {...sortDragProps(`group-members:${flow.flow_id}`,member,(a,b)=>setMembers(old=>{const next=[...old];moveToTarget(next,a,b,x=>x);return next;}))}><span>{index + 1}. {flow.steps.find(s => s.step_id === member)?.name}</span><div className="button-row"><button className="icon-button" title={tr("Move step up in group")} aria-label={tr("Move {0} up within group",[flow.steps.find(s => s.step_id === member)?.name])} disabled={!index} onClick={() => move(member, -1)}><Icon name="up" size={13} /></button><button className="icon-button" title={tr("Move step down in group")} aria-label={tr("Move {0} down within group",[flow.steps.find(s => s.step_id === member)?.name])} disabled={index === ordered.length - 1} onClick={() => move(member, 1)}><Icon name="down" size={13} /></button></div></div>)}</div>
  </div><div className="modal-footer">{group && <button className="button danger-text" title={tr("Remove the named group; return members to adjacent sequential steps, retaining their position.")} onClick={() => { onChange(f => dissolveGroup(f, group.id)); onClose(); }}>{tr("Dissolve execution group")}</button>}<button className="button" onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={!name.trim() || !ordered.length} onClick={commit}>{tr("Apply grouping")}</button></div></Modal>;
}
