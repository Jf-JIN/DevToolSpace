import type { RunEventChannel } from '../../types/mock';
import type { InputPrompt, LogEntry, RunEvent, RunHistory, RunPreview, TaskState } from '../../types/index';
import { previewId as id } from '../../utils/id.ts';
import { mockControl, randomInt, runOutcome, sleep } from './control.ts';
import { readHistories, rememberHistory } from './data.ts';
import { gateState } from '../../utils/execution-groups.ts';

type ActiveRun = { history: RunHistory; abort: AbortController; tasks: Map<string, AbortController>; wake: () => void; channel: RunEventChannel; inputs: Map<string, () => void>; closedInputs: Set<string>; prompts: Map<string, InputPrompt> };
const activeRuns = new Map<string, ActiveRun>();
const finished = new Map<string, RunHistory>();
export function deleteFinishedHistory(runId: string) { if (activeRuns.has(runId)) throw new Error('该记录仍在执行, 暂不能删除'); finished.delete(runId); }
export function clearFinishedHistory(removeRecords = false) { if (removeRecords) finished.clear(); else finished.forEach(history => { history.logs = []; }); }
const terminal = (state: TaskState) => state !== 'Pending' && state !== 'Running';
function emit(run: ActiveRun, event: RunEvent): void { run.channel.onmessage(event); }
function log(run: ActiveRun, task: string | null, text: string, stream: LogEntry['stream'] = 'System') {
  const entry: LogEntry = { timestamp: new Date().toISOString(), task_id: task, text, stream };
  run.history.logs.push(entry); if (run.history.logs.length > 1500) run.history.logs.shift(); emit(run, { type: 'Log', data: entry });
}
function stepState(run: ActiveRun, step: string, state: TaskState, reason: string | null = null) {
  if (run.history.result.steps[step] === 'Cancelled' && state !== 'Cancelled') return;
  run.history.result.steps[step] = state; if (reason) run.history.result.step_reasons[step] = reason;
  emit(run, { type: 'StepState', data: { step_id: step, state, reason } });
}
function taskState(run: ActiveRun, task: string, state: TaskState) { run.history.result.tasks[task].unit_state = state; emit(run, { type: 'TaskState', data: { task_id: task, state } }); }
function progress(run: ActiveRun, task: string, percent: number) { run.history.ui!.progress[task] = percent; emit(run, { type: 'Progress', data: { task_id: task, percent } }); }
function prompt(run: ActiveRun, task: string, value: InputPrompt) { run.prompts.set(task, value); (run.history.ui!.prompts ??= {})[task] = value; emit(run, { type: 'Prompt', data: { task_id: task, ...value } }); }
export function activeRunId(): string | null { return activeRuns.keys().next().value ?? null; }
export function activeRunIds(): string[] { return [...activeRuns.keys()]; }
export function getHistory(runId: string): RunHistory {
  const record = activeRuns.get(runId)?.history ?? finished.get(runId) ?? readHistories().find(history => history.result.run_id === runId);
  if (!record) throw new Error('没有找到这条运行记录. '); return structuredClone(record);
}
export function startSimulation(preview: RunPreview, channel: RunEventChannel): string {
  if (activeRuns.size >= 64) throw new Error('同时运行数已达 64');
  const runId = id(); const timestamp = new Date().toISOString();
  const history: RunHistory = { schema_version: 1, plan: structuredClone(preview.plan), logs: [], result: { run_id: runId, state: 'Running', started_at: timestamp, finished_at: timestamp,
    tasks: structuredClone(preview.plan.units), steps: Object.fromEntries(preview.plan.order.map(step => [step, 'Pending' as const])), step_reasons: {} }, ui: { progress: {}, prompts: {}, selection: preview.selection } };
  const run: ActiveRun = { history, abort: new AbortController(), tasks: new Map(Object.keys(history.plan.units).map(id => [id, new AbortController()])), wake: () => {}, channel, inputs: new Map(), closedInputs: new Set(), prompts: new Map() };
  run.abort.signal.addEventListener('abort', () => { run.tasks.forEach(task => task.abort()); run.wake(); }, { once: true });
  activeRuns.set(runId, run); const outcome = runOutcome(); const fast = mockControl.getSnapshot().settings.runSpeed === 'fast';
  setTimeout(() => { void simulate(run, outcome, fast).catch(error => finishUnexpected(run, error)); }, 35);
  return runId;
}
async function performTask(run: ActiveRun, taskId: string, outcome: ReturnType<typeof runOutcome>, target: boolean, fast: boolean): Promise<TaskState> {
  const task = run.history.result.tasks[taskId]; const body = task.config.body; const signal = run.tasks.get(taskId)!.signal;
  const startedAt = new Date().toISOString(); let attempt = 0;
  while (attempt <= task.config.policy.max_retries) {
    if (signal.aborted) return 'Cancelled'; attempt++; emit(run, { type: 'Attempt', data: { task_id: taskId, attempt } });
    progress(run, taskId, 0);
    log(run, taskId, `第 ${attempt} 次尝试 · ${body.type === 'LocalCommand' ? '本地命令' : body.type === 'RemoteCommand' ? '远端命令' : body.type === 'Upload' ? '上传文件' : '下载文件'}\n`);
    const error = target && (outcome === 'failure' || (outcome === 'timeout' && task.config.policy.timeout !== 0) || (outcome === 'retry' && attempt === 1));
    if (!await sleep(fast ? 15 : randomInt(500, 950), signal)) return 'Cancelled';
    progress(run, taskId, 12);
    if (body.type === 'Upload' || body.type === 'Download') {
      log(run, taskId, `${body.config.local_path} ${body.type === 'Upload' ? '→' : '←'} ${body.config.remote_path}\n`);
      for (const percent of [24, 58, 100]) {
        if (!await sleep(fast ? 10 : 330, signal)) return 'Cancelled';
        if (error && percent === 100) break;
        progress(run, taskId, percent);
        log(run, taskId, `  ${body.type === 'Upload' ? 'Uploading' : 'Downloading'} ${percent}% · ${(percent * .42).toFixed(1)} MB\n`, 'Stdout');
      }
    } else {
      if (Object.keys(body.config.execution_env ?? {}).length) log(run, taskId, `载入环境变量: ${Object.keys(body.config.execution_env!).join(', ')}\n`);
      log(run, taskId, `$ ${body.config.command}\n`, 'Stdout');
      if (!await sleep(fast ? 10 : 650, signal)) return 'Cancelled';
      progress(run, taskId, 65);
      if (!error) log(run, taskId, body.type === 'LocalCommand' ? '\x1b[32m✓\x1b[0m \x1b[36mEnvironment checked\x1b[0m\n\x1b[32m✓\x1b[0m \x1b[33mBuild output ready\x1b[0m\n' : '\x1b[32m✓\x1b[0m \x1b[36mRemote command accepted\x1b[0m\n', 'Stdout');
      if (body.config.interactive && !error) {
        const password = body.config.inputPrompt === 'password';
        const message = password ? 'Password:' : 'Are you sure? [y/N]';
        let resume!: () => void; const input = new Promise<boolean>(resolve => { resume = () => resolve(true); }); run.inputs.set(taskId, resume);
        prompt(run, taskId, { message, password, waiting: true }); progress(run, taskId, 80);
        log(run, taskId, '' + message + '\n', 'Stdout');
        await Promise.race([input, sleep(fast ? 20 : 30000, signal)]); run.inputs.delete(taskId);
        prompt(run, taskId, { message, password, waiting: false });
        if (signal.aborted) return 'Cancelled';
        log(run, taskId, '已继续运行. \n');
      }
    }
    if (error) {
      const message = outcome === 'timeout' ? '任务等待超时. ' : body.type === 'Upload' ? '远端目标目录拒绝写入. ' : '命令返回非零退出码. ';
      log(run, taskId, `${message}\n`, 'Stderr');
      if (attempt <= task.config.policy.max_retries) { log(run, taskId, `将在 ${task.config.policy.retry_delay} 秒后重试…\n`); if (!await sleep(fast ? 10 : Math.min(task.config.policy.retry_delay * 500, 2500), signal)) return 'Cancelled'; continue; }
      task.result = { exit_code: outcome === 'timeout' ? null : 1, error: message, attempts: attempt, started_at: startedAt, finished_at: new Date().toISOString() }; return 'Failed';
    }
    log(run, taskId, '\x1b[32m✓ 步骤执行完成\x1b[0m\n', 'Stdout');
    progress(run, taskId, 100);
    task.result = { exit_code: 0, error: null, attempts: attempt, started_at: startedAt, finished_at: new Date().toISOString() }; return 'Success';
  }
  return 'Failed';
}
async function simulate(run: ActiveRun, outcome: ReturnType<typeof runOutcome>, fast: boolean): Promise<void> {
  const { plan, result } = run.history; const workers = new Map<string, Promise<string>>();
  const orderedTasks = [...new Set(plan.order.map(step => plan.work_to_task[step]))]; const target = orderedTasks[Math.min(1, orderedTasks.length - 1)];
  log(run, null, '开始执行. \n');
  const concurrency = 32;
  while (true) {
    if (run.abort.signal.aborted) {
      await Promise.all(workers.values()); workers.clear();
      plan.order.forEach(step => { if (!terminal(result.steps[step])) stepState(run, step, 'Cancelled', '用户取消了本次运行. '); });
      Object.keys(result.tasks).forEach(task => { if (!terminal(result.tasks[task].unit_state)) taskState(run, task, 'Cancelled'); });
      break;
    }
    for (const step of plan.order) {
      if (terminal(result.steps[step])) continue;
      const gate = gateState(plan, step, result.steps);
      if (gate === 'waiting') continue;
      if (gate === 'blocked') { stepState(run, step, 'Skipped', '前置执行组或步骤未能完成. '); continue; }
      if (plan.steps[step].scope_skipped) { stepState(run, step, 'Skipped', '此步骤未选择当前服务器. '); continue; }
      const task = result.tasks[plan.work_to_task[step]];
      if (terminal(task.unit_state)) { stepState(run, step, task.unit_state, task.result?.error ?? null); continue; }
      if (task.unit_state === 'Running') { if (result.steps[step] === 'Pending') stepState(run, step, 'Running'); continue; }
      if (workers.size >= concurrency || workers.has(task.unit_id)) continue;
      workers.set(task.unit_id, (async () => {
        const release = await acquireSlot(run.tasks.get(task.unit_id)!.signal);
        if (!release) return task.unit_id;
        try { taskState(run, task.unit_id, 'Running'); task.source_steps.forEach(owner => { if (!terminal(result.steps[owner]) && gateState(plan, owner, result.steps) === 'ready') stepState(run, owner, 'Running'); });
          const state = await performTask(run, task.unit_id, outcome, task.unit_id === target, fast); taskState(run, task.unit_id, state); return task.unit_id;
        } finally { release(); }
      })());
    }
    cancelUnusedTasks(run);
    if (plan.order.every(step => terminal(result.steps[step])) && !workers.size) break;
    if (workers.size) { const wake = new Promise<string>(resolve => { run.wake = () => resolve(''); }); const completed = await Promise.race([...workers.values(), wake]); run.wake = () => {}; if (completed) workers.delete(completed); }
    else {
      // Completed shared results can unlock additional logical owners in a subsequent pass.
      const unresolved = plan.order.filter(step => !terminal(result.steps[step]));
      if (!unresolved.length) break;
      if (!unresolved.some(step => gateState(plan, step, result.steps) !== 'waiting')) throw new Error('执行计划无法继续, 请检查依赖关系. ');
    }
  }
  Object.keys(result.tasks).forEach(task => { if (result.tasks[task].unit_state === 'Pending') taskState(run, task, run.tasks.get(task)!.signal.aborted ? 'Cancelled' : 'Skipped'); });
  result.state = run.abort.signal.aborted || (Object.values(result.steps).includes('Cancelled') && !Object.values(result.steps).includes('Failed')) ? 'Cancelled' : Object.entries(result.steps).some(([step, state]) => state === 'Failed' || (state === 'Skipped' && !plan.steps[step].scope_skipped)) ? 'Failed' : 'Success';
  result.finished_at = new Date().toISOString();
  log(run, null, `本次运行${result.state === 'Success' ? '成功完成' : result.state === 'Failed' ? '存在失败步骤' : '已取消'}. \n`);
  finished.set(result.run_id, structuredClone(run.history)); if (finished.size > 30) finished.delete(finished.keys().next().value!);
  try { rememberHistory(run.history); } catch { emit(run, { type: 'Error', data: { message: '运行已结束, 但浏览器历史缓存写入失败. 当前结果仍可查看. ' } }); }
  activeRuns.delete(result.run_id); emit(run, { type: 'Finished', data: { run_id: result.run_id, state: result.state } });
}
let concurrencyValue = 3;
let slotsUsed = 0;
const slotWaiters = new Set<() => void>();
const wakeSlots = () => [...slotWaiters].forEach(wake => wake());
export function setRunConcurrency(value: number) { concurrencyValue = Math.max(1, Math.min(32, value)); wakeSlots(); }
async function acquireSlot(signal: AbortSignal): Promise<(() => void) | null> {
  while (!signal.aborted) {
    if (slotsUsed < concurrencyValue) { slotsUsed++; return () => { slotsUsed--; wakeSlots(); }; }
    await new Promise<void>(resolve => { const wake = () => { slotWaiters.delete(wake); signal.removeEventListener('abort', wake); resolve(); }; slotWaiters.add(wake); signal.addEventListener('abort', wake, { once: true }); });
  }
  return null;
}
function finishUnexpected(run: ActiveRun, error: unknown) {
  run.abort.abort();
  const message = error instanceof Error ? error.message : String(error); log(run, null, message + '\n', 'Stderr');
  run.history.plan.order.forEach(step => { if (!terminal(run.history.result.steps[step])) stepState(run, step, 'Failed', message); });
  run.history.result.state = 'Failed'; run.history.result.finished_at = new Date().toISOString(); finished.set(run.history.result.run_id, structuredClone(run.history));
  try { rememberHistory(run.history); } catch { /* The in-memory record remains available. */ }
  activeRuns.delete(run.history.result.run_id); emit(run, { type: 'Finished', data: { run_id: run.history.result.run_id, state: 'Failed' } });
}
function cancelUnusedTasks(run: ActiveRun) {
  for(const [id,task] of Object.entries(run.history.result.tasks)) if (!terminal(task.unit_state) && task.source_steps.some(step=>run.history.result.steps[step]==='Cancelled') && task.source_steps.every(step=>terminal(run.history.result.steps[step]))) { run.tasks.get(id)!.abort(); run.inputs.get(id)?.(); }
}
export function cancelSimulation(runId: string, scope?: { projectId: string; flowId?: string }): void {
  const run = activeRuns.get(runId); if (!run) throw new Error('运行已结束, 无需再次取消. ');
  if (!scope) { run.abort.abort(); run.inputs.forEach(resume => resume()); return; }
  const project = run.history.plan.projects.find(p=>p.project_id===scope.projectId);
  if (!project || (scope.flowId && !project.flows.some(f=>f.flow_id===scope.flowId))) throw new Error('所选项目或流程不在此轮运行中');
  const ids = run.history.plan.order.filter(id=>{const step=run.history.plan.steps[id];return step.project_id===scope.projectId && (!scope.flowId || step.flow_id===scope.flowId) && !terminal(run.history.result.steps[id]);});
  if(!ids.length)throw new Error('所选范围已结束, 无需停止');
  ids.forEach(id=>stepState(run,id,'Cancelled','用户停止了此项目或流程'));cancelUnusedTasks(run);run.wake();
}
export function inputSimulation(runId: string, taskId: string, line: string | null, hidden: boolean): void {
  const run = activeRuns.get(runId); if (!run || run.tasks.get(taskId)?.signal.aborted || run.history.result.tasks[taskId]?.unit_state !== 'Running') throw new Error('当前步骤没有可用的输入通道. ');
  const body = run.history.result.tasks[taskId].config.body;
  if (!('interactive' in body.config) || !body.config.interactive || run.closedInputs.has(taskId)) throw new Error('当前步骤的标准输入已关闭. ');
  if (line !== null && (line.length > 4096 || /[\n\r\0]/.test(line))) throw new Error('每次发送一行内容, 最多 4096 个字符. ');
  const privateInput = hidden || run.prompts.get(taskId)?.password || ('inputPrompt' in body.config && body.config.inputPrompt === 'password');
  log(run, taskId, line === null ? '标准输入已结束. \n' : privateInput ? '已收到一行输入(内容已隐藏). \n' : `已收到输入: ${line}\n`);
  if (line === null) run.closedInputs.add(taskId); run.inputs.get(taskId)?.();
}
