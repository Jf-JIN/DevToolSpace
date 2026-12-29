import { readCache, writeCache, writeCacheDurable } from '../../utils/cache.ts';
import type { HistorySummary, RunHistory, TaskState, Workspace } from '../../types/index';
import { previewId as id } from '../../utils/id.ts';
import { initialWorkspace } from './factories.ts';
import { buildPreviewPlan, validateWorkspace } from './plan.ts';

const WORKSPACE_KEY = 'devtoolspace.ui-simulator.workspace.v2';
const HISTORY_KEY = 'devtoolspace.ui-simulator.history.v2';
let current: Workspace | null = null;
let records: RunHistory[] | null = null;
const read = readCache;
const write = writeCache;
export function readPreviousWorkspace(): Workspace { const cached = read('devtoolspace.ui-simulator.workspace.v1'); if (!cached) throw new Error('当前浏览器没有上一版演示配置. '); const workspace = JSON.parse(cached) as Workspace; validateWorkspace(workspace); return workspace; }

function seededHistory(workspace: Workspace, index: number, state: TaskState): RunHistory {
  const candidates = workspace.projects.filter(p => p.flows.some(f => f.enable && f.steps.some(s => s.enabled))); const project = candidates[index % candidates.length]; const plan = buildPreviewPlan(workspace, [project.project_id]);
  const started = Date.now() - (index + 1) * 3_600_000; const startedAt = new Date(started).toISOString(); const finishedAt = new Date(started + 18_400 + index * 2050).toISOString();
  const tasks = structuredClone(plan.units); const steps: Record<string, TaskState> = {}; const reasons: Record<string, string> = {};
  plan.order.forEach((step, position) => {
    const outcome: TaskState = state === 'Success' ? 'Success' : position === 0 ? 'Success' : position === 1 ? state : state === 'Cancelled' ? 'Cancelled' : 'Skipped';
    steps[step] = outcome; const task = tasks[plan.work_to_task[step]]; task.unit_state = outcome;
    if (outcome === 'Failed') reasons[step] = '传输被拒绝, 请检查目标目录权限. ';
    if (outcome === 'Skipped') reasons[step] = '前置步骤失败, 未继续执行. ';
    if (outcome === 'Cancelled') reasons[step] = '用户取消了这次运行. ';
    task.result = outcome === 'Success' || outcome === 'Failed' ? { exit_code: outcome === 'Success' ? 0 : 1, error: reasons[step] ?? null, attempts: 1, started_at: startedAt, finished_at: finishedAt } : null;
  });
  return { schema_version: 1, plan, result: { run_id: id(), state, started_at: startedAt, finished_at: finishedAt, tasks, steps, step_reasons: reasons }, logs: [
    { timestamp: startedAt, task_id: null, stream: 'System', text: '开始执行. \n' },
    ...plan.order.filter(step => steps[step] === 'Success' || steps[step] === 'Failed').map(step => ({ timestamp: finishedAt, task_id: plan.work_to_task[step], stream: steps[step] === 'Success' ? 'Stdout' as const : 'Stderr' as const, text: steps[step] === 'Success' ? `✓ ${plan.steps[step].name} 完成\n` : `${reasons[step]}\n` })),
  ] };
}
export function readWorkspace(): Workspace {
  if (!current) {
    const cached = read(WORKSPACE_KEY);
    current = cached ? JSON.parse(cached) as Workspace : initialWorkspace(); validateWorkspace(current);
    if (!cached) write(WORKSPACE_KEY, JSON.stringify(current));
  }
  return structuredClone(current);
}
export async function saveWorkspace(workspace: Workspace): Promise<Workspace> {
  validateWorkspace(workspace); const previous = readWorkspace();
  if (workspace.revision !== previous.revision) throw new Error('配置版本已变化, 请重新加载演示工作区后再保存. ');
  const saved = structuredClone(workspace); saved.revision = previous.revision + 1;
  await writeCacheDurable(WORKSPACE_KEY, JSON.stringify(saved)); current = saved; return structuredClone(saved);
}
export function readHistories(): RunHistory[] {
  if (!records) {
    const cached = read(HISTORY_KEY);
    const workspace = readWorkspace();
    records = cached ? JSON.parse(cached) as RunHistory[] : workspace.projects.some(p => p.flows.some(f => f.enable && f.steps.some(s => s.enabled))) ? ['Success', 'Failed', 'Cancelled', 'Success'].map((state, index) => seededHistory(workspace, index, state as TaskState)) : [];
    if (!Array.isArray(records)) throw new Error('演示历史格式不正确, 可以在模拟器中恢复初始数据. ');
    records.forEach(history => {
      if (history.result.state === 'Running') {
        history.result.state = 'Cancelled'; history.result.finished_at = new Date().toISOString();
        Object.keys(history.result.steps).forEach(step => { if (['Pending', 'Running'].includes(history.result.steps[step])) { history.result.steps[step] = 'Cancelled'; history.result.step_reasons[step] = '应用重新打开, 上一轮运行已中止. '; } });
        Object.values(history.result.tasks).forEach(task => { if (['Pending', 'Running'].includes(task.unit_state)) task.unit_state = 'Cancelled'; });
      }
    });
    if (!cached) write(HISTORY_KEY, JSON.stringify(records));
  }
  return structuredClone(records);
}
export function rememberHistory(history: RunHistory): void {
  const next = [structuredClone(history), ...readHistories().filter(record => record.result.run_id !== history.result.run_id)].slice(0, 30);
  records = next; write(HISTORY_KEY, JSON.stringify(next));
}
export function summarize(history: RunHistory): HistorySummary {
  return { run_id: history.result.run_id, project_names: history.plan.projects.map(project => project.name), environments: [...new Set(history.plan.projects.map(project => project.environment))],
    flow_names: [...new Set(Object.values(history.plan.steps).map(step => step.flow_name))], state: history.result.state, started_at: history.result.started_at, finished_at: history.result.finished_at,
    step_count: history.plan.order.length, task_count: Object.keys(history.plan.units).length };
}
export function restoreDemoData(empty = false): void {
  const workspace = initialWorkspace(); if (empty) workspace.projects = [];
  const histories = empty ? [] : ['Success', 'Failed', 'Cancelled', 'Success'].map((state, index) => seededHistory(workspace, index, state as TaskState));
  write(WORKSPACE_KEY, JSON.stringify(workspace)); write(HISTORY_KEY, JSON.stringify(histories)); current = workspace; records = histories;
}

export function clearHistoryData(removeRecords = false) { const next = removeRecords ? [] : readHistories().map(history => ({ ...history, logs: [] })); write(HISTORY_KEY, JSON.stringify(next)); records = next; }
export function deleteHistoryData(runId: string) {
  const all = readHistories();
  if (!all.some(record => record.result.run_id === runId)) throw new Error('没有找到运行记录');
  const next = all.filter(record => record.result.run_id !== runId);
  write(HISTORY_KEY, JSON.stringify(next)); records = next;
}
