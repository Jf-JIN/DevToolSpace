import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mockApi as api } from '../src/api/mock/index.ts';
import { mockControl } from '../src/api/mock/control.ts';
import { readWorkspace } from '../src/api/mock/data.ts';
import type { RunEvent } from '../src/types/index';
import { flowLogs, flowPages, completion } from '../src/utils/run-view.ts';
import type { RunView } from '../src/stores/WorkspaceStore';

beforeEach(async () => {
  mockControl.configure({ mode: 'success', delay: 'instant', runOutcome: 'success', runSpeed: 'fast', next: null });
  await api.restoreDemo(); mockControl.clearCalls();
});

test('one-shot failure applies only to its chosen operation', async () => {
  const boot = await api.loadWorkspace(); const binding = boot.workspace.projects[0].ssh_bindings[0];
  mockControl.configure({ next: { operation: 'connection', outcome: 'failure' } });
  await api.createStep('新步骤');
  assert.equal(mockControl.getSnapshot().settings.next?.operation, 'connection');
  await assert.rejects(api.testBinding(binding.config));
  assert.equal(mockControl.getSnapshot().settings.next, null);
  await api.testBinding(binding.config);
  assert.deepEqual(mockControl.getSnapshot().calls.filter(call => call.operation === 'connection').map(call => call.outcome), ['success', 'failure']);
});

test('failed save preserves both saved data and the editable draft', async () => {
  const original = readWorkspace(); const draft = structuredClone(original); draft.projects[0].description = '尚未保存的编辑';
  mockControl.configure({ next: { operation: 'save', outcome: 'failure' } });
  await assert.rejects(api.saveWorkspace(draft));
  assert.deepEqual(readWorkspace(), original); assert.equal(draft.projects[0].description, '尚未保存的编辑');
  const saved = await api.saveWorkspace(draft);
  assert.equal(saved.revision, original.revision + 1); assert.equal(readWorkspace().projects[0].description, '尚未保存的编辑');
});

test('timeout is recorded distinctly and the same request can be retried', async () => {
  mockControl.configure({ next: { operation: 'history', outcome: 'timeout' } });
  await assert.rejects(api.histories(), /超时/);
  assert.equal(mockControl.getSnapshot().calls[0].outcome, 'timeout');
  assert.ok((await api.histories()).length > 0);
});

test('validation failure and protected environment confirmation have concrete UI errors', async () => {
  const boot = await api.loadWorkspace(); const project = boot.workspace.projects[0];
  project.environment = '生产环境'; project.ssh_bindings.forEach(binding => { binding.env_name = '生产环境'; });
  await api.saveWorkspace(boot.workspace);
  const preview = await api.previewRun([project.project_id]); assert.deepEqual(preview.required_confirmations, ['生产环境']);
  await assert.rejects(api.startRun(preview.preview_id, [], { onmessage() {} }), /环境名称/);
  const draft = readWorkspace(); draft.projects[0].flows[0].steps[0].step_config.policy.timeout = -1;
  await api.saveWorkspace(draft);
  await assert.rejects(api.previewRun([project.project_id]), /超时或重试/);
});

async function runScenario(outcome: 'success' | 'failure' | 'timeout' | 'retry', cancel = false, onEvent?: (event: RunEvent, runId: string) => void) {
  mockControl.configure({ runOutcome: outcome });
  const workspace = readWorkspace(); const preview = await api.previewRun([workspace.projects[0].project_id]);
  const events: RunEvent[] = []; let runId = ''; let cancelSent = false;
  let resolve!: (id: string) => void; const finished = new Promise<string>(done => { resolve = done; });
  runId = await api.startRun(preview.preview_id, [], { onmessage(event) {
    events.push(event);
    onEvent?.(event, runId);
    if (cancel && !cancelSent && event.type === 'TaskState' && event.data.state === 'Running') { cancelSent = true; void api.cancelRun(runId); }
    if (event.type === 'Finished') resolve(event.data.run_id);
  } });
  const guard = new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(new Error('Mock run did not finish')), 4000); timer.unref(); });
  const history = await api.history(await Promise.race([finished, guard])); return { history, events };
}

test('successful run emits progress, completes every step, and appears in history', async () => {
  const { history, events } = await runScenario('success');
  assert.equal(history.result.state, 'Success'); assert.ok(Object.values(history.result.steps).every(state => state === 'Success'));
  assert.ok(events.some(event => event.type === 'Log' && event.data.text.includes('100%')));
  assert.ok((await api.histories()).some(item => item.run_id === history.result.run_id));
  assert.ok(history.logs[0].text.includes('开始执行'));
});

test('mid-run failure shows an error and skips dependent steps', async () => {
  const { history } = await runScenario('failure');
  assert.equal(history.result.state, 'Failed'); assert.ok(Object.values(history.result.steps).includes('Failed'));
  assert.ok(Object.values(history.result.steps).includes('Skipped')); assert.ok(Object.keys(history.result.step_reasons).length > 0);
});

test('task timeout is visible in output and blocks dependent steps', async () => {
  const workspace = readWorkspace();
  workspace.projects[0].flows.forEach(flow => flow.steps.forEach(step => { step.step_config.policy.timeout = 60; }));
  await api.saveWorkspace(workspace);
  const { history } = await runScenario('timeout');
  assert.equal(history.result.state, 'Failed');
  assert.ok(history.logs.some(log => log.stream === 'Stderr' && log.text.includes('超时')));
  assert.ok(Object.values(history.result.tasks).some(task => task.result?.exit_code === null && task.result.error?.includes('超时')));
  assert.ok(Object.values(history.result.steps).includes('Skipped'));
});

test('hidden input is not echoed and ending input rejects later sends', async () => {
  let inputChecks = Promise.resolve(); let sent = false; let inputError: unknown; const secret = 'demo-private-input';
  const { history } = await runScenario('success', false, (event, runId) => {
    if (sent || event.type !== 'Prompt' || !event.data.waiting) return;
    sent = true; const taskId = event.data.task_id;
    inputChecks = (async () => {
      await assert.rejects(api.sendInput(runId, taskId, 'two\nlines', false), /一行/);
      await api.sendInput(runId, taskId, secret, true);
    })().catch(error => { inputError = error; });
  });
  await inputChecks; if (inputError) throw inputError;
  assert.ok(sent); assert.equal(history.result.state, 'Success');
  assert.ok(history.logs.some(log => log.text.includes('内容已隐藏')));
  assert.ok(!history.logs.some(log => log.text.includes(secret)));
  sent = false;
  const second = await runScenario('success', false, (event, runId) => {
    if (sent || event.type !== 'Prompt' || !event.data.waiting) return;
    sent = true; const taskId = event.data.task_id;
    inputChecks = (async () => {
      await api.sendInput(runId, taskId, null, true);
      await assert.rejects(api.sendInput(runId, taskId, 'late input', false), /输入.*关闭|输入通道/);
    })().catch(error => { inputError = error; });
  });
  await inputChecks; if (inputError) throw inputError;
  assert.ok(sent); assert.ok(second.history.logs.some(log => log.text.includes('标准输入已结束')));
});

test('retry scenario emits a second attempt and recovers', async () => {
  const { history, events } = await runScenario('retry');
  assert.equal(history.result.state, 'Success'); assert.ok(events.some(event => event.type === 'Attempt' && event.data.attempt === 2));
  assert.ok(history.logs.some(log => log.text.includes('重试')));
});

test('cancellation settles pending and running steps without pretending they succeeded', async () => {
  const { history } = await runScenario('success', true);
  assert.equal(history.result.state, 'Cancelled');
  assert.ok(Object.values(history.result.steps).includes('Cancelled'));
  assert.ok(!Object.values(history.result.steps).includes('Running'));
});

test('invalid import and empty-workspace scenes do not require Rust', async () => {
  const previous = readWorkspace();
  await assert.rejects(api.validateImport('{ bad json'), /JSON/);
  await assert.rejects(api.validateImport(JSON.stringify({ schema_version: 999, revision: 0, projects: [] })), /版本/);
  assert.deepEqual(readWorkspace(), previous);
  const empty = await api.restoreDemo(true); assert.equal(empty.workspace.projects.length, 0); assert.equal(empty.histories.length, 0);
  const project = await api.createProject('blank', '我的第一个项目');
  assert.equal(project.flows.length, 1); assert.equal(project.flows[0].steps.length, 0);
});

test('one step can run alone or include its actual predecessors', async () => {
  const project = readWorkspace().projects[0]; const flow = project.flows[0]; const upload = flow.steps[1];
  const alone = await api.previewRun({ kind: 'step', projectId: project.project_id, flowId: flow.flow_id, stepId: upload.step_id, includeDependencies: false });
  assert.equal(alone.plan.order.length, project.ssh_bindings.length); assert.ok(alone.plan.order.every(id => alone.plan.steps[id].source_step_id === upload.step_id)); assert.deepEqual(alone.plan.dependencies[upload.step_id], []);
  const withDependencies = await api.previewRun({ kind: 'step', projectId: project.project_id, flowId: flow.flow_id, stepId: upload.step_id, includeDependencies: true });
  assert.equal(withDependencies.plan.order.length, 2 * project.ssh_bindings.length); assert.ok(withDependencies.plan.order.includes(flow.steps[0].step_id));
});

test('flow selection includes only chosen flows and two flows share one build', async () => {
  const project = readWorkspace().projects[0]; const [a, b] = project.flows;
  const one = await api.previewRun({ kind: 'flows', projectId: project.project_id, flowIds: [b.flow_id], includeDependencies: true });
  assert.ok(Object.values(one.plan.steps).every(step => step.flow_id === b.flow_id));
  const two = await api.previewRun({ kind: 'flows', projectId: project.project_id, flowIds: [a.flow_id, b.flow_id], includeDependencies: true });
  assert.equal(flowPages(two.plan).length, 2 * project.ssh_bindings.length); assert.equal(two.plan.work_to_task[a.steps[0].step_id], two.plan.work_to_task[b.steps[0].step_id]);
  assert.equal(Object.keys(two.plan.units).length, two.plan.order.length - (2 * project.ssh_bindings.length - 1));
});

test('script file and parameters are resolved independently of text command', async () => {
  const workspace = readWorkspace(); const project = workspace.projects[1]; const flow = project.flows[0];
  const preview = await api.previewRun({ kind: 'step', projectId: project.project_id, flowId: flow.flow_id, stepId: flow.steps[0].step_id, includeDependencies: false });
  const body = Object.values(preview.plan.units)[0].config.body;
  assert.ok('command' in body.config); assert.ok(body.config.command.includes('build.ps1')); assert.ok(body.config.command.includes('-Configuration Release'));
  assert.ok(!body.config.command.includes('${project.root}'));
  const malformed = structuredClone(workspace); const malformedBody = malformed.projects[1].flows[0].steps[0].step_config.body;
  if (malformedBody.type === 'LocalCommand') malformedBody.config.source = { type: 'script', path: 123 as unknown as string, arguments: '' };
  await assert.rejects(api.validateImport(JSON.stringify(malformed)), /脚本文件与参数/);
  const first = flow.steps[0].step_config.body; if (first.type === 'LocalCommand') first.config.source = { type: 'script', path: '', arguments: '' };
  await api.saveWorkspace(workspace);
  await assert.rejects(api.previewRun([project.project_id]), /脚本文件路径/);
});

test('rerun creates new task identities and preserves historical configuration', async () => {
  const workspace = readWorkspace(); const project = workspace.projects[0]; const snapshot = (await api.previewRun([project.project_id])).plan;
  const originalCommand = Object.values(snapshot.units).find(unit => unit.config.body.type === 'LocalCommand')!.config.body.config;
  const first = project.flows[0].steps[0].step_config.body; if (first.type === 'LocalCommand') first.config.command = 'echo changed';
  await api.saveWorkspace(workspace); const replay = await api.previewSnapshot(snapshot);
  assert.equal(replay.replay, true); assert.ok(Object.keys(replay.plan.units).every(id => !snapshot.units[id]));
  const replayCommand = Object.values(replay.plan.units).find(unit => unit.config.body.type === 'LocalCommand')!.config.body.config;
  assert.deepEqual(replayCommand, originalCommand); assert.deepEqual(replay.plan.dependencies, snapshot.dependencies);
});

test('ordinary input is visible while password prompts force redaction', async () => {
  const secret = 'demo-password-do-not-log'; let plain = false; let password = false; let inputError: unknown; const sends: Promise<void>[] = [];
  const { history } = await runScenario('success', false, (event, runId) => {
    if (event.type !== 'Prompt' || !event.data.waiting) return;
    if (!event.data.password && !plain) { plain = true; sends.push(api.sendInput(runId, event.data.task_id, 'yes-review', false).catch(error => { inputError = error; })); }
    if (event.data.password && !password) { password = true; sends.push(api.sendInput(runId, event.data.task_id, secret, false).catch(error => { inputError = error; })); }
  });
  await Promise.all(sends); if (inputError) throw inputError;
  assert.ok(plain && password); assert.ok(history.logs.some(log => log.text.includes('yes-review'))); assert.ok(!history.logs.some(log => log.text.includes(secret)));
});

test('per-step progress and flow pages keep unrelated command output separate', async () => {
  const { history, events } = await runScenario('success'); const plan = history.plan; const pages = flowPages(plan);
  const run: RunView = { runId: history.result.run_id, plan, state: history.result.state, stepStates: history.result.steps,
    taskStates: Object.fromEntries(Object.values(history.result.tasks).map(task => [task.unit_id, task.unit_state])), reasons: history.result.step_reasons,
    logs: history.logs, attempts: {}, progress: history.ui!.progress, prompts: {}, startedAt: history.result.started_at };
  assert.ok(events.some(event => event.type === 'Progress' && event.data.percent > 0 && event.data.percent < 100));
  assert.equal(completion(run, plan.order), 100); assert.ok(Object.values(history.ui!.progress).every(percent => percent === 100));
  const bOnlyTask = plan.work_to_task[pages[1].ids[1]];
  run.logs = [...run.logs, { timestamp: new Date().toISOString(), task_id: bOnlyTask, stream: 'Stdout', text: 'only-flow-B' }];
  assert.ok(!flowLogs(run, pages[0].ids).some(log => log.text === 'only-flow-B')); assert.ok(flowLogs(run, pages[1].ids).some(log => log.text === 'only-flow-B'));
});

test('custom template stores a snapshot and creates projects with fresh identities', async () => {
  const source = readWorkspace().projects[0]; const template = await api.saveTemplate({ name: 'review-template', description: 'from docs', project: source });
  const copy = await api.createProject(template.id, 'created-from-template');
  assert.notEqual(copy.project_id, source.project_id); assert.notEqual(copy.flows[0].steps[0].step_id, source.flows[0].steps[0].step_id); assert.equal(copy.flows.length, source.flows.length);
  mockControl.configure({ next: { operation: 'templateEdit', outcome: 'failure' } });
  await assert.rejects(api.saveTemplate({ name: 'changed-name', description: 'failed' }, template.id));
  assert.equal((await api.templates()).find(item => item.id === template.id)!.name, 'review-template');
  await api.removeTemplates([template.id]); assert.ok(!(await api.templates()).some(item => item.id === template.id));
});

test('template batch import is atomic and exported builtins retain their actual steps', async () => {
  const before = await api.templates();
  await assert.rejects(api.importTemplates(JSON.stringify([{ name: 'should-not-save', description: '' }, { description: 'missing name' }])));
  assert.deepEqual(await api.templates(), before);
  assert.deepEqual(before.filter(t=>t.origin==='builtin').map(t=>t.id),['blank']);
  const packages = await api.templatePackages(['blank']); packages[0].name = 'imported-blank-review';
  const imported = await api.importTemplates(JSON.stringify(packages)); const project = await api.createProject(imported[0].id, 'imported-copy');
  assert.equal(project.flows[0].steps.length, 0); await api.removeTemplates([imported[0].id]);
});

test('plugin import, enable state and command generation support failure recovery', async () => {
  const plugin = await api.importPlugin(JSON.stringify({ name: 'review-command-plugin', version: '1.0', kind: 'command', command: 'echo plugin' }));
  const values = { entry: '', name: '', onefile: true, windowed: false, icon: '' };
  assert.equal(await api.pluginCommand(plugin.id, values), 'echo plugin');
  await api.updatePlugin(plugin.id, false); await assert.rejects(api.pluginCommand(plugin.id, values), /未启用/);
  await api.updatePlugin(plugin.id, true); mockControl.configure({ next: { operation: 'pluginUse', outcome: 'timeout' } });
  await assert.rejects(api.pluginCommand(plugin.id, values), /超时/); assert.equal(await api.pluginCommand(plugin.id, values), 'echo plugin');
  const before = await api.plugins(); await assert.rejects(api.importPlugins(JSON.stringify([{ name: 'atomic-plugin', version: '1', kind: 'command', command: 'echo test' }, { name: 'invalid' }]))); assert.deepEqual(await api.plugins(), before);
  await api.removePlugins([plugin.id]);
});

/* Compact UI models: distinct variables, cross-flow copies, global server selection. */
import { commandEnvironment, copyStepTo, normalizeServers, removeServer, selectServer, serverReferences, updateServer } from '../src/utils/ui-model.ts';
import { buildPreviewPlan, validateWorkspace } from '../src/api/mock/plan.ts';

test('environment groups load by execution location and can be overridden per step', () => {
  const project = readWorkspace().projects[0];
  project.environment_sets = [
    { id: 'local-env', name: '本地构建', scope: 'local', autoLoad: true, values: { PATH_EXTRA: 'D:/tools', MODE: 'local' } },
    { id: 'remote-env', name: '远端发布', scope: 'remote', autoLoad: true, values: { MODE: 'remote' } },
    { id: 'common-env', name: '通用', scope: 'both', autoLoad: false, values: { MODE: 'custom' } },
  ];
  assert.deepEqual(commandEnvironment(project, true), { PATH_EXTRA: 'D:/tools', MODE: 'local' });
  assert.deepEqual(commandEnvironment(project, false), { MODE: 'remote' });
  assert.deepEqual(commandEnvironment(project, true, []), {});
  assert.deepEqual(commandEnvironment(project, true, ['local-env', 'common-env']), { PATH_EXTRA: 'D:/tools', MODE: 'custom' });
  assert.throws(() => commandEnvironment(project, true, ['remote-env']), /不适用/);
  assert.throws(() => commandEnvironment(project, true, ['gone']), /不存在/);
});

test('environment loading is separate from project-variable substitution and task sharing', () => {
  const workspace = readWorkspace(); const project = workspace.projects[0];
  project.variables.name = 'App';
  project.environment_sets = [{ id: 'env-one', name: '构建环境', scope: 'local', autoLoad: true, values: { APP_ENV: 'release' } }];
  const first = project.flows[0].steps[0]; const second = project.flows[1].steps[0];
  for (const step of [first, second]) if (step.step_config.body.type === 'LocalCommand') step.step_config.body.config.command = 'echo ${name}; echo $env:APP_ENV';
  const all = buildPreviewPlan(workspace, [project.project_id]);
  const body = all.units[all.work_to_task[first.step_id]].config.body;
  assert.equal('command' in body.config && body.config.command, 'echo App; echo $env:APP_ENV');
  assert.deepEqual('execution_env' in body.config && body.config.execution_env, { APP_ENV: 'release' });
  assert.equal(all.work_to_task[first.step_id], all.work_to_task[second.step_id]);
  if (second.step_config.body.type === 'LocalCommand') second.step_config.body.config.environment_set_ids = [];
  const different = buildPreviewPlan(workspace, [project.project_id]);
  assert.notEqual(different.work_to_task[first.step_id], different.work_to_task[second.step_id]);
  project.environment_sets[0].values['INVALID KEY'] = 'value';
  assert.throws(() => validateWorkspace(workspace), /环境变量组/);
});

test('copying a step across projects maps environments and preserves destination variable values', () => {
  const workspace = readWorkspace(); const source = workspace.projects[0]; const dest = workspace.projects[1]; const original = source.flows[0].steps[2];
  source.environment_sets = [{ id: 'release-env', name: '发布环境', scope: 'remote', autoLoad: true, values: { RELEASE_MODE: 'stable' } }];
  const snapshot = structuredClone(source); dest.variables.version = 'destination';
  const copy = copyStepTo(workspace, source.project_id, original.step_id, { projectId: dest.project_id, flowId: dest.flows[0].flow_id, bindingId: dest.ssh_bindings[0].binding_id, copyVariables: true, overwriteVariables: false, keepDependencies: true });
  assert.deepEqual(source, snapshot); assert.notEqual(copy.step_id, original.step_id); assert.notEqual(copy.step_config.body.config.config_id, original.step_config.body.config.config_id);
  assert.deepEqual(copy.depends_on, []); assert.equal(dest.variables.version, 'destination');
  assert.equal(dest.environment_sets!.length, 1); assert.equal(dest.environment_sets![0].autoLoad, false); assert.notEqual(dest.environment_sets![0].id, 'release-env');
  const config = copy.step_config.body.config; assert.ok('command' in config);
  if ('command' in config) assert.deepEqual(config.environment_set_ids, [dest.environment_sets![0].id]);
  assert.equal('binding_id' in config && config.binding_id, dest.ssh_bindings[0].binding_id); validateWorkspace(workspace);
});

test('same-project copy optionally retains dependencies and failed copy requests preserve drafts', async () => {
  const workspace = readWorkspace(); const project = workspace.projects[0]; const step = project.flows[0].steps[1];
  const options = { projectId: project.project_id, flowId: project.flows[1].flow_id, copyVariables: true, overwriteVariables: false, keepDependencies: true };
  const copy = copyStepTo(workspace, project.project_id, step.step_id, options); assert.deepEqual(copy.depends_on, step.depends_on);
  const snapshot = structuredClone(workspace); mockControl.configure({ next: { operation: 'duplicate', outcome: 'failure' } });
  await assert.rejects(api.copyStepTo(workspace, project.project_id, step.step_id, options)); assert.deepEqual(workspace, snapshot);
  const returned = await api.copyStepTo(workspace, project.project_id, step.step_id, options); assert.deepEqual(workspace, snapshot); assert.equal(returned.workspace.projects[0].flows[1].steps.length, project.flows[1].steps.length + 1);
});

test('global servers keep project binding identities while editing selected snapshots together', () => {
  const workspace = normalizeServers(readWorkspace()); assert.deepEqual(normalizeServers(workspace), workspace);
  const shared = workspace.servers!.find(server => serverReferences(workspace, server.binding_id).length > 1)!;
  assert.ok(shared); const refs = serverReferences(workspace, shared.binding_id); const ids = refs.map(ref => ref.binding.binding_id);
  shared.name = '统一服务器'; shared.config.host = '192.0.2.99'; updateServer(workspace, shared);
  assert.deepEqual(serverReferences(workspace, shared.binding_id).map(ref => ref.binding.binding_id), ids);
  assert.ok(serverReferences(workspace, shared.binding_id).every(ref => ref.binding.name === '统一服务器' && ref.binding.config.host === '192.0.2.99'));
  const blank = workspace.projects[2]; const chosen = selectServer(blank, shared); assert.equal(selectServer(blank, shared), chosen); assert.equal(blank.ssh_bindings.length, 1); assert.equal(blank.ssh_bindings[0].env_name, blank.environment);
  validateWorkspace(workspace);
});

test('deleting a used server requires a replacement and remaps every step without dangling references', () => {
  const workspace = normalizeServers(readWorkspace()); const server = workspace.servers![0]; const replacement = workspace.servers![1];
  const ref = serverReferences(workspace, server.binding_id)[0]; ref.project.flows[0].targets = { mode: 'selected', bindingIds: [ref.binding.binding_id] };
  assert.throws(() => removeServer(workspace, server.binding_id), /替代服务器/);
  removeServer(workspace, server.binding_id, replacement.binding_id);
  assert.equal(serverReferences(workspace, server.binding_id).length, 0); assert.ok(!normalizeServers(workspace).servers!.some(s => s.binding_id === server.binding_id));
  validateWorkspace(workspace); assert.ok(buildPreviewPlan(workspace, [workspace.projects[0].project_id]).order.length);
});

test('project duplication remaps environment IDs and retains global server choices', async () => {
  const workspace = normalizeServers(readWorkspace()); const project = workspace.projects[0];
  project.environment_sets = [{ id: 'build-env', name: 'Build', scope: 'local', autoLoad: false, values: { MODE: 'release' } }];
  const config = project.flows[0].steps[0].step_config.body.config; if ('command' in config) config.environment_set_ids = ['build-env'];
  const copy = await api.duplicateProject(project); workspace.projects.push(copy);
  assert.notEqual(copy.environment_sets![0].id, 'build-env');
  const copiedConfig = copy.flows[0].steps[0].step_config.body.config;
  assert.deepEqual('command' in copiedConfig && copiedConfig.environment_set_ids, [copy.environment_sets![0].id]);
  assert.equal(copy.server_refs![copy.ssh_bindings[0].binding_id], project.server_refs![project.ssh_bindings[0].binding_id]); validateWorkspace(workspace);
});
import { previewStoragePaths, validateStorageChoice } from '../src/utils/storage-paths.ts';
import { ansiLogChunk, stripAnsi } from '../src/utils/ansi.ts';

test('ordinary startup remains reliable while explicit load failures can still be tested', async () => {
  mockControl.configure({ mode: 'random', failureRate: 100 });
  const boot = await api.loadWorkspace(); assert.ok(boot.workspace.projects.length);
  mockControl.configure({ next: { operation: 'load', outcome: 'failure' } });
  await assert.rejects(api.loadWorkspace());
  assert.ok((await api.loadWorkspace()).workspace.projects.length);
});

test('platform defaults separate Windows AppData and Linux config/state paths', () => {
  const windows = previewStoragePaths({ mode: 'system' }, 'windows');
  assert.equal(windows.configDir, '%LOCALAPPDATA%\\DevToolSpace'); assert.equal(windows.stateDir, '%LOCALAPPDATA%\\DevToolSpace\\state');
  const linux = previewStoragePaths({ mode: 'system' }, 'linux');
  assert.equal(linux.configDir, '~/.config/DevToolSpace'); assert.equal(linux.stateDir, '~/.local/state/DevToolSpace');
  assert.equal(previewStoragePaths({ mode: 'portable' }, 'windows').configDir, '<程序目录>');
  assert.throws(() => validateStorageChoice({ mode: 'custom', configDir: './data', stateDir: './state' }, 'windows'), /绝对路径/);
  validateStorageChoice({ mode: 'custom', configDir: 'D:\\config', stateDir: 'D:\\state' }, 'windows');
  validateStorageChoice({ mode: 'custom', configDir: '/home/demo/config', stateDir: '/home/demo/state' }, 'linux');
});

test('clearing logs retains run snapshots while clearing history preserves workspace configuration', async () => {
  const workspace = readWorkspace(); const existing = await api.histories(); assert.ok(existing.length);
  await api.clearLogs(); assert.equal((await api.histories()).length, existing.length);
  const record = await api.history(existing[0].run_id); assert.equal(record.logs.length, 0); assert.ok(record.plan.order.length);
  await api.clearHistory(); assert.deepEqual(await api.histories(), []); assert.deepEqual(readWorkspace(), workspace);
});

test('failed cleanup preserves logs and completed-run caches are also cleared', async () => {
  const { history } = await runScenario('success'); const snapshot = await api.history(history.result.run_id);
  mockControl.configure({ next: { operation: 'cleanup', outcome: 'failure' } });
  await assert.rejects(api.clearLogs()); assert.deepEqual((await api.history(history.result.run_id)).logs, snapshot.logs);
  await api.clearLogs(); assert.equal((await api.history(history.result.run_id)).logs.length, 0);
  await api.clearHistory(); await assert.rejects(api.history(history.result.run_id), /没有找到/);
});

test('ANSI display retains embedded colors while exported plain logs remove control codes', () => {
  const text = '\x1b[32mSuccess\x1b[0m \x1b[38;2;255;100;30mwarning\x1b[0m\n';
  const chunk = ansiLogChunk({ timestamp: '2026-12-20T12:00:00Z', task_id: 'task', stream: 'Stdout', text }, '构建');
  assert.ok(chunk.includes('\x1b[32mSuccess')); assert.ok(stripAnsi(chunk).includes('[构建] Success warning'));
  assert.equal(stripAnsi(text), 'Success warning\n');
});

test('cross-project copy carries only environment groups applicable to that command', () => {
  const workspace = readWorkspace(); const source = workspace.projects[0]; const target = workspace.projects[1];
  source.environment_sets = [
    { id: 'local-only', name: 'Local', scope: 'local', autoLoad: true, values: { LOCAL: '1' } },
    { id: 'remote-only', name: 'Remote', scope: 'remote', autoLoad: true, values: { REMOTE: '1' } },
  ];
  const step = source.flows[0].steps[0];
  const copy = copyStepTo(workspace, source.project_id, step.step_id, { projectId: target.project_id, flowId: target.flows[0].flow_id, copyVariables: true, overwriteVariables: false, keepDependencies: false });
  assert.equal(target.environment_sets!.length, 1); assert.equal(target.environment_sets![0].scope, 'local');
  const plan = buildPreviewPlan(workspace, { kind: 'step', projectId: target.project_id, flowId: target.flows[0].flow_id, stepId: copy.step_id, includeDependencies: false });
  const config = plan.units[plan.work_to_task[copy.step_id]].config.body.config;
  assert.deepEqual('execution_env' in config && config.execution_env, { LOCAL: '1' });
});

import { customInterpreter, interpreterConfig, interpreterTargetKey, parseInterpreterProbe } from '../src/utils/interpreters.ts';
import { interpreterSnapshot, refreshInterpreterCandidates } from '../src/stores/InterpreterStore.ts';
import { commandText } from '../src/utils/command.ts';

test('Windows probe format keeps distinct executable paths and ignores unavailable entries and build tools', () => {
  const raw = [
    { name: 'pwsh', path: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', version: '7.5.0', available: true },
    { name: 'pwsh', path: 'D:\\Tools\\pwsh.exe', version: '7.4.6', available: true },
    { name: 'pwsh', path: 'd:\\tools\\PWSH.EXE', version: '7.4.6', available: true },
    { name: 'bash', path: null, version: null, available: false },
    { name: 'cargo', path: 'C:\\Tools\\cargo.exe', version: '1.94', available: true },
  ];
  const candidates = parseInterpreterProbe('\uFEFF' + JSON.stringify(raw));
  assert.equal(candidates.length, 2); assert.notEqual(candidates[0].id, candidates[1].id);
  assert.ok(candidates.every(item => item.kind === 'PowerShell7' && item.syntax === 'powershell'));
});

test('Linux probe supports script runtimes and unknown interpreters without requiring a new enum', () => {
  const candidates = parseInterpreterProbe([
    { name: 'sh', path: '/bin/sh', version: null, available: true },
    { name: 'python3', path: '/usr/bin/python3', version: '3.12.3', available: true },
    { name: 'node', path: '/usr/bin/node', version: '22.24.0', available: true },
    { name: 'elvish', path: '/opt/new-shell/elvish', version: null, available: true },
    { name: 'git', path: '/usr/bin/git', version: '2.43', available: true },
  ]);
  assert.equal(candidates.length, 4); assert.equal(candidates[1].syntax, 'python'); assert.equal(candidates[2].syntax, 'javascript');
  assert.equal(candidates[3].kind, 'Custom'); assert.equal(interpreterConfig(candidates[3]).executable, '/opt/new-shell/elvish');
  assert.throws(() => parseInterpreterProbe('{broken'), /JSON/);
  assert.throws(() => parseInterpreterProbe([{ name: 'python', available: true, path: null, version: null }]), /路径/);
});

test('interpreter refresh deduplicates requests and preserves candidates after a failed refresh', async () => {
  const target = { type: 'local' as const };
  const first = refreshInterpreterCandidates(target, 'windows'); const second = refreshInterpreterCandidates(target, 'windows');
  assert.equal(first, second); const candidates = await first;
  assert.ok(candidates.filter(item => item.name === 'pwsh').length >= 2);
  assert.equal(mockControl.getSnapshot().calls.filter(call => call.operation === 'interpreters').length, 1);
  mockControl.configure({ next: { operation: 'interpreters', outcome: 'failure' } });
  await assert.rejects(refreshInterpreterCandidates(target, 'windows'));
  assert.equal(interpreterSnapshot(target, 'windows').status, 'error'); assert.deepEqual(interpreterSnapshot(target, 'windows').candidates, candidates);
  await refreshInterpreterCandidates(target, 'windows'); assert.equal(interpreterSnapshot(target, 'windows').status, 'ready');
});

test('local and remote candidates stay isolated when targets or server configuration change', async () => {
  const workspace = readWorkspace(); const binding = workspace.projects[0].ssh_bindings[0];
  const remote = { type: 'remote' as const, binding };
  const changed = { type: 'remote' as const, binding: { ...structuredClone(binding), config: { ...binding.config, host: '192.0.2.123' } } };
  const local = { type: 'local' as const };
  assert.notEqual(interpreterTargetKey(remote, 'windows'), interpreterTargetKey(changed, 'windows'));
  const untouched = interpreterSnapshot(changed, 'windows'); const localBefore = interpreterSnapshot(local, 'windows');
  const refresh = refreshInterpreterCandidates(remote, 'windows'); assert.equal(interpreterSnapshot(remote, 'windows').status, 'loading'); await refresh;
  assert.equal(interpreterSnapshot(changed, 'windows'), untouched); assert.equal(interpreterSnapshot(local, 'windows'), localBefore);
  assert.ok(interpreterSnapshot(remote, 'windows').candidates.some(item => item.path === '/bin/bash'));
});

test('Custom interpreter survives save/import and resolves project variables for text and script modes', async () => {
  const workspace = readWorkspace(); const project = workspace.projects[0]; const flow = project.flows[0]; const step = flow.steps[0];
  project.root_dir = '/work/MyApp'; step.step_config.body = { type: 'LocalCommand', config: { config_id: step.step_config.body.config.config_id, kind: 'Custom', command: 'print("${version}")', cwd: null, interactive: false,
    interpreter: { ...customInterpreter(), executable: '${project.root}/tools/python', command_args: '-I -c', script_args: '-I', syntax: 'python' } } };
  const saved = await api.saveWorkspace(workspace); const imported = await api.validateImport(JSON.stringify(saved));
  assert.deepEqual(imported.projects[0].flows[0].steps[0].step_config.body, step.step_config.body);
  const selection = { kind: 'step' as const, projectId: project.project_id, flowId: flow.flow_id, stepId: step.step_id, includeDependencies: false };
  let plan = buildPreviewPlan(workspace, selection); let body = plan.units[plan.work_to_task[step.step_id]].config.body;
  assert.ok(body.type === 'LocalCommand'); if (body.type !== 'LocalCommand') return;
  assert.equal(body.config.interpreter!.executable, '/work/MyApp/tools/python'); assert.equal(body.config.command, 'print("2026.12.20")');
  step.step_config.body.config.source = { type: 'script', path: '${project.root}/release.py', arguments: '--version ${version}' };
  plan = buildPreviewPlan(workspace, selection); body = plan.units[plan.work_to_task[step.step_id]].config.body;
  assert.ok('command' in body.config && body.config.command.includes("'/work/MyApp/tools/python' -I '/work/MyApp/release.py' --version 2026.12.20"));
  step.step_config.body.config.interpreter!.executable = '';
  assert.throws(() => buildPreviewPlan(workspace, selection), /解释器可执行文件路径/);
});

test('task sharing distinguishes Custom interpreters and startup arguments', () => {
  const workspace = readWorkspace(); const project = workspace.projects[0]; const first = project.flows[0].steps[0]; const second = project.flows[1].steps[0];
  const config = { ...customInterpreter(), executable: '/opt/python', command_args: '-c', syntax: 'python' as const };
  for (const step of [first, second]) { step.step_config.policy.reuse = 'ShareWithinRun'; const id = step.step_config.body.config.config_id; step.step_config.body = { type: 'LocalCommand', config: { config_id: id, kind: 'Custom', command: 'print(1)', cwd: null, interactive: false, interpreter: structuredClone(config) } }; }
  let plan = buildPreviewPlan(workspace, [project.project_id]); assert.equal(plan.work_to_task[first.step_id], plan.work_to_task[second.step_id]);
  if (second.step_config.body.type === 'LocalCommand') second.step_config.body.config.interpreter!.command_args = '-I -c';
  plan = buildPreviewPlan(workspace, [project.project_id]); assert.notEqual(plan.work_to_task[first.step_id], plan.work_to_task[second.step_id]);
});

test('script invocation uses the exact selected probe executable and preserves paths with spaces', () => {
  const candidate = parseInterpreterProbe([{ name: 'pwsh', path: 'D:\\Tools Suite\\pwsh.exe', version: '7.5', available: true }])[0];
  const body = { type: 'LocalCommand' as const, config: { config_id: 'config', kind: candidate.kind, command: '', cwd: null, interactive: false, interpreter: interpreterConfig(candidate), source: { type: 'script' as const, path: "D:/workspace/o'neil/build.ps1", arguments: '-Release' } } };
  const call = commandText(body); assert.ok(call.includes("'D:\\Tools Suite\\pwsh.exe'")); assert.ok(call.includes('-NoProfile -File')); assert.ok(call.includes("o''neil"));
});
