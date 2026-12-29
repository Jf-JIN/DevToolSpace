import type { DependencyGate, ExecutionGroup, ExecutionPlan, TargetSelection, TaskState, WorkFlow } from '../types/index';

export const GROUP_LABEL = { sequence: '顺序执行', 'parallel-all': '并行共时', 'parallel-any': '并行独立' };
export const GROUP_HINT = { sequence: '组内依次执行, 全部完成后进入下一组. ', 'parallel-all': '组内同时启动, 全部完成后进入下一组. ', 'parallel-any': '组内同时启动, 任一任务完成即可进入下一组; 其余任务继续运行. 失败停止的任务不会释放后续步骤. ' };
export function selectedTargets(selection: TargetSelection | undefined, inherited: string[]): string[] {
  return selection?.mode === 'selected' ? [...selection.bindingIds] : [...inherited];
}
/** Old dependency graphs remain untouched until the user creates groups. */
export function flowGates(flow: WorkFlow): Record<string, DependencyGate[]> {
  const result: Record<string, DependencyGate[]> = Object.fromEntries(flow.steps.map(s => [s.step_id, []]));
  if (!flow.groups?.length) return result;
  const active = new Set(flow.steps.filter(s => s.enabled).map(s => s.step_id));
  const groups = flow.groups.map(g => ({ ...g, step_ids: g.step_ids.filter(id => active.has(id)) })).filter(g => g.step_ids.length);
  // Ungrouped steps retain their visible order after the explicitly configured groups.
  const grouped = new Set(groups.flatMap(g => g.step_ids));
  for (const step of flow.steps.filter(s => active.has(s.step_id) && !grouped.has(s.step_id))) groups.push({ id: step.step_id, name: '', mode: 'sequence', step_ids: [step.step_id] });
  let previous: ExecutionGroup | undefined;
  for (const group of groups) {
    group.step_ids.forEach((step, index) => {
      if (group.mode === 'sequence' && index > 0) result[step].push({ mode: 'all', step_ids: [group.step_ids[index - 1]] });
      else if (previous) result[step].push({ mode: previous.mode === 'parallel-any' ? 'any' : 'all', step_ids: previous.mode === 'sequence' ? previous.step_ids.slice(-1) : [...previous.step_ids] });
    });
    previous = group;
  }
  return result;
}
export function gateState(plan: ExecutionPlan, step: string, states: Record<string, TaskState>): 'waiting' | 'ready' | 'blocked' {
  const gates = plan.gates?.[step] ?? [{ mode: 'all' as const, step_ids: plan.dependencies[step] }];
  const settled = (id: string) => ['Success', 'Failed', 'Skipped', 'Cancelled'].includes(states[id]);
  const accepted = (id: string) => states[id] === 'Success' || (states[id] === 'Failed' && plan.steps[id].fail_policy === 'Continue') || (states[id] === 'Skipped' && plan.steps[id].scope_skipped);
  let waiting = false;
  for (const gate of gates) {
    if (!gate.step_ids.length) continue;
    if (gate.mode === 'any') {
      const eligible = gate.step_ids.filter(id => !plan.steps[id].scope_skipped);
      if (eligible.some(accepted)) continue;
      if ((eligible.length ? eligible : gate.step_ids).every(settled)) { if (!eligible.length) continue; return 'blocked'; }
      waiting = true;
    } else {
      if (gate.step_ids.some(id => settled(id) && !accepted(id))) return 'blocked';
      if (!gate.step_ids.every(settled)) waiting = true;
    }
  }
  return waiting ? 'waiting' : 'ready';
}
