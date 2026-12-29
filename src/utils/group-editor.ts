import type { ExecutionGroup, WorkFlow } from '../types/index';
import { previewId as id } from './id.ts';
export type VisibleGroup = ExecutionGroup & { implicit?: boolean };
/** Display existing dependencies without rewriting saved configuration. */
export function visibleGroups(flow: WorkFlow): VisibleGroup[] {
  if (!flow.steps.length) return [];
  if (flow.groups?.length) {
    const groups: VisibleGroup[] = flow.groups.map(g => ({ ...g, step_ids: g.step_ids.filter(s => flow.steps.some(step => step.step_id === s)) })).filter(g => g.step_ids.length);
    const grouped = new Set(groups.flatMap(g => g.step_ids)); const remaining = flow.steps.filter(s => !grouped.has(s.step_id)).map(s => s.step_id);
    if (remaining.length) groups.push({ id: '__rest_' + remaining[0], name: '后续步骤', mode: 'sequence', step_ids: remaining, implicit: true });
    return groups;
  }
  const pending = new Set(flow.steps.map(s => s.step_id)), done = new Set<string>(), own = new Set(pending);
  const groups: VisibleGroup[] = [];
  while (pending.size) {
    const ready = flow.steps.filter(s => pending.has(s.step_id) && s.depends_on.every(dep => !own.has(dep) || done.has(dep))).map(s => s.step_id);
    // Invalid graphs stay editable; preflight remains responsible for reporting cycles.
    if (!ready.length) { groups.push({ id: '__graph_' + flow.flow_id, name: '待调整步骤', mode: 'sequence', step_ids: [...pending], implicit: true }); break; }
    const mode = ready.length > 1 ? 'parallel-all' : 'sequence'; const last = groups[groups.length - 1];
    if (mode === 'sequence' && last?.mode === 'sequence') last.step_ids.push(...ready);
    else groups.push({ id: '__view_' + ready[0], name: mode === 'sequence' ? '顺序步骤' : '并行步骤', mode, step_ids: ready, implicit: true });
    ready.forEach(step => { pending.delete(step); done.add(step); });
  }
  return groups;
}
function rewrite(flow: WorkFlow, groups: ExecutionGroup[]) {
  const own = new Set(flow.steps.map(s => s.step_id));
  // Group ordering replaces same-flow edges; external prerequisites are retained.
  flow.steps.forEach(step => { step.depends_on = step.depends_on.filter(dep => !own.has(dep)); });
  flow.groups = groups.filter(g => g.step_ids.length).map(g => ({ id: g.id.startsWith('__') ? id() : g.id, name: g.name, mode: g.mode, step_ids: [...g.step_ids] }));
  const positions = new Map(flow.groups.flatMap(g=>g.step_ids).map((id,index)=>[id,index]));
  flow.steps.sort((a,b)=>(positions.get(a.step_id)??Number.MAX_SAFE_INTEGER)-(positions.get(b.step_id)??Number.MAX_SAFE_INTEGER));
}
export function reorderStep(flow: WorkFlow, stepId: string, beforeId: string) {
  if(stepId===beforeId)return;
  const groups=visibleGroups(flow),source=groups.find(g=>g.step_ids.includes(stepId)),target=groups.find(g=>g.step_ids.includes(beforeId));
  if(!source||!target)return;
  const flattened=groups.flatMap(g=>g.step_ids);const after=flattened.indexOf(stepId)<flattened.indexOf(beforeId);
  source.step_ids=source.step_ids.filter(id=>id!==stepId);
  target.step_ids.splice(target.step_ids.indexOf(beforeId)+(after?1:0),0,stepId);rewrite(flow,groups);
}
export function reorderExecutionGroup(flow: WorkFlow, sourceId: string, targetId: string) {
  const groups=visibleGroups(flow),index=groups.findIndex(g=>g.id===sourceId),target=groups.findIndex(g=>g.id===targetId);
  if(index<0||target<0||index===target)return;
  const [group]=groups.splice(index,1);groups.splice(target,0,group);rewrite(flow,groups);
}
export function setGroupMode(flow: WorkFlow, groupId: string, mode: ExecutionGroup['mode']) {
  const groups = visibleGroups(flow); const group = groups.find(g => g.id === groupId); if (!group || group.mode === mode) return;
  group.mode = mode; rewrite(flow, groups);
}
export function applyGroup(flow: WorkFlow, definition: ExecutionGroup, editingId?: string) {
  const sections = visibleGroups(flow); const selected = new Set(definition.step_ids);
  if (!selected.size || selected.size !== definition.step_ids.length || [...selected].some(member => !flow.steps.some(s => s.step_id === member))) throw new Error('请选择有效且不重复的步骤. ');
  const result: ExecutionGroup[] = []; let inserted = false;
  const current = { ...definition, id: editingId && !editingId.startsWith('__') ? editingId : id(), step_ids: [...definition.step_ids] };
  for (const section of sections) {
    if (section.id === editingId) {
      result.push(current); inserted = true;
      const released = section.step_ids.filter(s => !selected.has(s)); if (released.length) result.push({ id: id(), name: '后续步骤', mode: 'sequence', step_ids: released });
      continue;
    }
    if (!editingId && !inserted && section.step_ids.some(s => selected.has(s))) {
      const anchor = section.step_ids.findIndex(s => selected.has(s));
      const before = section.step_ids.slice(0, anchor).filter(s => !selected.has(s)); const after = section.step_ids.slice(anchor).filter(s => !selected.has(s));
      if (before.length) result.push({ ...section, step_ids: before });
      result.push(current); inserted = true;
      if (after.length) result.push({ ...section, id: before.length ? id() : section.id, step_ids: after });
    } else { const remaining = section.step_ids.filter(s => !selected.has(s)); if (remaining.length) result.push({ ...section, step_ids: remaining }); }
  }
  if (!inserted) result.push(current); rewrite(flow, result);
}
export function moveGroup(flow: WorkFlow, groupId: string, direction: number) {
  const groups = visibleGroups(flow); const index = groups.findIndex(g => g.id === groupId); const next = index + direction;
  if (index < 0 || next < 0 || next >= groups.length) return;
  [groups[index], groups[next]] = [groups[next], groups[index]]; rewrite(flow, groups);
}
export function moveGroupStep(flow: WorkFlow, stepId: string, direction: number) {
  const groups = visibleGroups(flow); const group = groups.find(g => g.step_ids.includes(stepId)); if (!group) return;
  const index = group.step_ids.indexOf(stepId), next = index + direction; if (next < 0 || next >= group.step_ids.length) return;
  [group.step_ids[index], group.step_ids[next]] = [group.step_ids[next], group.step_ids[index]]; rewrite(flow, groups);
}
export function dissolveGroup(flow: WorkFlow, groupId: string) {
  const groups = visibleGroups(flow); const index = groups.findIndex(g => g.id === groupId); if (index < 0) return;
  const group = groups[index]; group.mode = 'sequence'; group.name = '顺序步骤'; group.id = id();
  if (groups[index - 1]?.mode === 'sequence') { groups[index - 1].step_ids.push(...group.step_ids); groups.splice(index, 1); }
  else if (groups[index + 1]?.mode === 'sequence') { groups[index + 1].step_ids.unshift(...group.step_ids); groups.splice(index, 1); }
  rewrite(flow, groups);
}
