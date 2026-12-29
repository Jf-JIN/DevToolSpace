import type { ExecutionPlan, TaskState } from '../types/index';
import type { RunView } from '../stores/WorkspaceStore';
export const settled = (state: TaskState) => state !== 'Running' && state !== 'Pending';
export function flowPages(plan: ExecutionPlan) {
  const pageKey = (id: string) => `${plan.steps[id].flow_id}/${plan.steps[id].binding_id ?? 'local'}`;
  const keys = [...new Set(plan.order.map(pageKey))];
  return keys.map(key => {
    const ids = plan.order.filter(id => pageKey(id) === key); const first = plan.steps[ids[0]];
    return { key, ids, name: first.flow_name + (first.server_name ? ` · ${first.server_name}` : ''), project: first.project_name };
  });
}
export function stepPercent(run: RunView, id: string) { return run.stepStates[id] === 'Success' ? 100 : run.progress[run.plan.work_to_task[id]] ?? 0; }
export function completion(run: RunView, ids: string[]) {
  return ids.length ? Math.round(ids.reduce((sum, id) => sum + (settled(run.stepStates[id] ?? 'Pending') ? 100 : stepPercent(run, id)), 0) / ids.length) : 0;
}
export function flowLogs(run: RunView, ids: string[], selectedId?: string) {
  const tasks = new Set((selectedId ? [selectedId] : ids).map(id => run.plan.work_to_task[id]));
  return run.logs.filter(log => log.task_id === null || tasks.has(log.task_id));
}
