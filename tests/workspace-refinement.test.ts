import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { initialWorkspace, newBinding, newProject, newStep } from '../src/api/mock/factories.ts';
import { buildPreviewPlan, validateWorkspace } from '../src/api/mock/plan.ts';
import { mockApi as api } from '../src/api/mock/index.ts';
import { mockControl } from '../src/api/mock/control.ts';
import { readWorkspace } from '../src/api/mock/data.ts';
import { normalizeServers, commandEnvironment, removeServer } from '../src/utils/ui-model.ts';
import { createPackage, importPackage, parsePackage } from '../src/utils/exchange.ts';
import { composeWorkspaceChanges, workspaceChanges, workspaceTitle } from '../src/utils/workspace-changes.ts';
import { flowGates, gateState } from '../src/utils/execution-groups.ts';
import { packageText, buildScriptBundle, splitArguments } from '../src/utils/script-export.ts';
import { flowPages } from '../src/utils/run-view.ts';
import type { ExecutionGroup, TaskState, Workspace, RunEvent } from '../src/types/index';

beforeEach(async () => { mockControl.configure({ mode: 'success', delay: 'instant', runOutcome: 'success', runSpeed: 'fast', next: null }); await api.restoreDemo(); });
function grouped(mode: ExecutionGroup['mode'] = 'parallel-any') {
  const ws = initialWorkspace(); const p = newProject('blank', '分组验证'); p.ssh_bindings = [newBinding('测试服务器', p.environment, '192.0.2.1')];
  const steps = ['较快步骤', '较慢步骤', '后续步骤'].map(name => { const s = newStep(name); if ('command' in s.step_config.body.config) s.step_config.body.config.command = 'echo check'; return s; });
  steps[1].step_config.body = { type: 'Upload', config: { config_id: 'upload-config', binding_id: '', local_path: 'D:/example', remote_path: '/opt/example' } };
  p.flows[0].steps = steps; p.flows[0].groups = [{ id: 'group-one', name: '执行组', mode, step_ids: steps.slice(0, 2).map(s => s.step_id) }, { id: 'group-two', name: '后续', mode: 'sequence', step_ids: [steps[2].step_id] }]; ws.projects = [p];
  return { ws, p, steps };
}
test('three group modes have distinct gates and any mode does not accept a stopped failure', () => {
  const { ws, p, steps } = grouped(); const plan = buildPreviewPlan(ws, [p.project_id]); const ids = steps.map(s => s.step_id);
  const states: Record<string, TaskState> = { [ids[0]]: 'Success', [ids[1]]: 'Running', [ids[2]]: 'Pending' };
  assert.equal(gateState(plan, ids[2], states), 'ready');
  states[ids[0]] = 'Failed'; assert.equal(gateState(plan, ids[2], states), 'waiting');
  states[ids[1]] = 'Failed'; assert.equal(gateState(plan, ids[2], states), 'blocked');
  plan.steps[ids[0]].fail_policy = 'Continue'; assert.equal(gateState(plan, ids[2], states), 'ready');
  p.flows[0].groups![0].mode = 'parallel-all'; const all = buildPreviewPlan(ws, [p.project_id]);
  states[ids[0]] = 'Success'; states[ids[1]] = 'Running'; assert.equal(gateState(all, ids[2], states), 'waiting');
  p.flows[0].groups![0].mode = 'sequence'; assert.deepEqual(flowGates(p.flows[0])[ids[1]], [{ mode: 'all', step_ids: [ids[0]] }]);
});
async function runDraft(ws: Workspace, projectId: string) {
  const preview = await api.previewDraft(ws, [projectId], true); const events: RunEvent[] = [];
  let done!: () => void; const finished = new Promise<void>(r => { done = r; });
  const id = await api.startRun(preview.preview_id, [], { onmessage(e) { events.push(e); if (e.type === 'Finished') done(); } });
  await Promise.race([finished, new Promise<never>((_, reject) => { const timer = setTimeout(() => reject(Error('Run timeout')), 4000); timer.unref(); })]);
  return { history: await api.history(id), events };
}
test('parallel-any starts the next group while its slower branch keeps running', async () => {
  const { ws, p, steps } = grouped(); const { history, events } = await runDraft(ws, p.project_id);
  const next = events.findIndex(e => e.type === 'StepState' && e.data.step_id === steps[2].step_id && e.data.state === 'Running');
  const slowEnd = events.findIndex(e => e.type === 'StepState' && e.data.step_id === steps[1].step_id && e.data.state === 'Success');
  assert.ok(next >= 0 && slowEnd > next); assert.equal(history.result.state, 'Success'); assert.ok(Object.values(history.result.steps).every(s => s === 'Success'));
});
test('parallel-all waits for both branches and isolated single-step runs prune groups', async () => {
  const { ws, p, steps } = grouped('parallel-all'); const { events } = await runDraft(ws, p.project_id);
  const next = events.findIndex(e => e.type === 'StepState' && e.data.step_id === steps[2].step_id && e.data.state === 'Running');
  assert.ok(steps.slice(0, 2).every(s => events.findIndex(e => e.type === 'StepState' && e.data.step_id === s.step_id && e.data.state === 'Success') < next));
  const plan = buildPreviewPlan(ws, { kind: 'step', projectId: p.project_id, flowId: p.flows[0].flow_id, stepId: steps[2].step_id, includeDependencies: false }); assert.deepEqual(plan.order, [steps[2].step_id]); assert.deepEqual(plan.dependencies[steps[2].step_id], []);
});
test('three targets expand every inherited step and a subset skips other servers without failing', async () => {
  const { ws, p, steps } = grouped(); p.ssh_bindings.push(newBinding('二号', p.environment, '192.0.2.2'), newBinding('三号', p.environment, '192.0.2.3'));
  steps[1].targets = { mode: 'selected', bindingIds: [p.ssh_bindings[0].binding_id, p.ssh_bindings[2].binding_id] };
  const plan = buildPreviewPlan(ws, [p.project_id]); assert.equal(plan.order.length, 9); assert.equal(flowPages(plan).length, 3);
  assert.equal(Object.values(plan.steps).filter(s => s.scope_skipped).length, 1);
  assert.deepEqual(new Set(Object.values(plan.units).filter(t => t.config.body.type === 'Upload').map(t => 'binding_id' in t.config.body.config && t.config.body.config.binding_id)), new Set(p.ssh_bindings.map(b => b.binding_id)));
  const { history } = await runDraft(ws, p.project_id); assert.equal(history.result.state, 'Success'); assert.equal(Object.values(history.result.steps).filter(s => s === 'Skipped').length, 1);
  p.flows[0].targets = { mode: 'selected', bindingIds: [p.ssh_bindings[0].binding_id] }; steps[1].targets = { mode: 'inherit' }; assert.equal(buildPreviewPlan(ws, [p.project_id]).order.length, 3);
});
test('draft previews never implicitly save configuration', async () => {
  const original = readWorkspace(); const draft = structuredClone(original); draft.projects[0].description = '保持未保存'; draft.settings.max_concurrent = 2;
  const preview = await api.previewDraft(draft, [draft.projects[0].project_id], true); assert.equal(preview.draft, true); assert.equal(preview.concurrency, 2); assert.deepEqual(readWorkspace(), original); assert.equal(preview.plan.projects[0].description, '保持未保存');
});
test('partial saving leaves unselected projects, flows and steps unchanged and title clears on revert', () => {
  const saved = normalizeServers(initialWorkspace()); const draft = structuredClone(saved);
  draft.projects[0].description = '项目编辑'; draft.projects[0].flows[0].name = '流程编辑'; draft.projects[0].flows[0].steps[0].name = '步骤编辑'; draft.settings.max_concurrent = 5;
  const changes = workspaceChanges(saved, draft); assert.equal(changes.length, 4); assert.match(workspaceTitle(changes), /多个\(4 项\)/);
  const step = changes.find(c => c.kind === 'step')!; assert.match(workspaceTitle([step]), /步骤「步骤编辑」/);
  const partial = composeWorkspaceChanges(saved, draft, [step.key]); validateWorkspace(partial);
  assert.equal(partial.projects[0].flows[0].steps[0].name, '步骤编辑'); assert.equal(partial.projects[0].flows[0].name, saved.projects[0].flows[0].name); assert.equal(partial.settings.max_concurrent, 3);
  assert.equal(workspaceChanges(partial, draft).length, 3); assert.equal(workspaceTitle(workspaceChanges(saved, structuredClone(saved))), 'DevToolSpace');
  const late = structuredClone(draft); late.projects[0].flows[0].steps[0].name = '保存期间的新编辑'; assert.equal(workspaceChanges(partial, late).filter(c => c.kind === 'step').length, 1);
});
test('server-only saving updates derived snapshots without committing project edits', () => {
  const saved = normalizeServers(initialWorkspace()); const draft = structuredClone(saved); const server = draft.servers![0]; server.config.host = '192.0.2.99';
  const changes = workspaceChanges(saved, draft); assert.equal(changes.length, 1); const next = composeWorkspaceChanges(saved, draft, [changes[0].key]);
  assert.ok(next.projects.flatMap(p => p.ssh_bindings.filter(b => p.server_refs?.[b.binding_id] === server.binding_id)).every(b => b.config.host === '192.0.2.99'));
  const p = draft.projects[0]; const newServer = newBinding('新增服务器', p.environment, '192.0.2.100'); draft.servers!.push(newServer); const binding = structuredClone(newServer); binding.binding_id += '-project'; p.ssh_bindings.push(binding); p.server_refs![binding.binding_id] = newServer.binding_id;
  assert.throws(() => composeWorkspaceChanges(saved, draft, ['project:' + p.project_id]), /同时勾选对应服务器/);
});
test('project migration preserves group modes, multiple targets and cross-project dependencies with new IDs', () => {
  const ws = normalizeServers(initialWorkspace()); const p = ws.projects[0]; p.flows[0].targets = { mode: 'selected', bindingIds: p.ssh_bindings.map(b => b.binding_id) };
  p.flows[0].steps[1].depends_on.push(ws.projects[1].flows[0].steps[0].step_id);
  const pack = parsePackage(packageText(createPackage(ws, { kind: 'project', ids: [p.project_id] }), 'json')); assert.equal(pack.workspace.projects.length, 2);
  const imported = importPackage(ws, pack); validateWorkspace(imported.workspace); assert.equal(imported.workspace.projects.length, ws.projects.length + 2);
  const copy = imported.workspace.projects.find(p => p.project_id === imported.projectId)!; assert.notEqual(copy.project_id, p.project_id);
  const copiedTarget = copy.flows[0].targets; assert.ok(copiedTarget?.mode === 'selected' && copiedTarget.bindingIds.every(id => copy.ssh_bindings.some(b => b.binding_id === id)));
  const foreignDep = copy.flows[0].steps[1].depends_on.find(id => !copy.flows.flatMap(f => f.steps).some(s => s.step_id === id))!;
  assert.ok(imported.workspace.projects.slice(ws.projects.length).flatMap(p => p.flows.flatMap(f => f.steps)).some(s => s.step_id === foreignDep));
  const groupedCopy = imported.workspace.projects.at(-1)!; assert.equal(groupedCopy.flows[0].groups![0].mode, 'parallel-all'); assert.ok(groupedCopy.flows[0].groups!.every(g => g.step_ids.every(id => groupedCopy.flows[0].steps.some(s => s.step_id === id))));
});
test('flow and step imports append fresh objects and keep environment groups isolated from existing commands', () => {
  const ws = normalizeServers(initialWorkspace()); const source = ws.projects[1]; const dest = ws.projects[0];
  source.environment_sets = [{ id: 'source-env', name: 'Source', scope: 'both', autoLoad: true, values: { ONLY_IMPORTED: 'yes' } }];
  const pack = createPackage(ws, { kind: 'flow', projectId: source.project_id, ids: [source.flows[0].flow_id] });
  const result = importPackage(ws, pack, { projectId: dest.project_id }); const target = result.workspace.projects[0]; const added = target.flows.at(-1)!;
  assert.equal(target.flows.length, dest.flows.length + 1); assert.notEqual(added.flow_id, source.flows[0].flow_id); assert.ok(target.environment_sets!.every(s => !s.autoLoad));
  assert.equal(commandEnvironment(target, true).ONLY_IMPORTED, undefined); const command = added.steps[0].step_config.body; assert.ok('command' in command.config); assert.equal(commandEnvironment(target, true, command.config.environment_set_ids).ONLY_IMPORTED, 'yes');
  const stepPack = createPackage(ws, { kind: 'step', projectId: source.project_id, flowId: source.flows[0].flow_id, ids: [source.flows[0].steps[2].step_id] }, false); assert.ok(stepPack.omitted_dependencies.length);
  const stepResult = importPackage(ws, stepPack, { projectId: dest.project_id, flowId: dest.flows[0].flow_id }); validateWorkspace(stepResult.workspace); assert.equal(stepResult.workspace.projects[0].flows[0].steps.length, dest.flows[0].steps.length + 1);
});
test('inherited server removal is allowed while explicit target references require replacement', () => {
  const ws = normalizeServers(initialWorkspace()); const p = ws.projects[0]; const id = p.server_refs![p.ssh_bindings[0].binding_id]; removeServer(ws, id); validateWorkspace(ws);
  assert.equal(p.ssh_bindings.length, 1);
  const remaining = p.ssh_bindings[0]; p.flows[0].targets = { mode: 'selected', bindingIds: [remaining.binding_id] }; const replacement = newBinding('替代', p.environment, '192.0.2.77'); ws.servers!.push(replacement);
  assert.throws(() => removeServer(ws, p.server_refs![remaining.binding_id]), /替代服务器/); removeServer(ws, p.server_refs![remaining.binding_id], replacement.binding_id); validateWorkspace(ws);
});
test('export parameter parsing retains spaces and Windows paths and rejects unfinished quotes', () => {
  assert.deepEqual(splitArguments('-File "C:\\folder with spaces\\build.ps1" --name ""'), ['-File', 'C:\\folder with spaces\\build.ps1', '--name', '']); assert.throws(() => splitArguments('"broken'), /未闭合/);
});
test('exported CMD runs plain commands sequentially with working directories and environment isolation', { timeout: 10000 }, () => {
  const root = mkdtempSync(join(tmpdir(), 'devtoolspace-export-test-')); const folder = join(root, 'folder with spaces'); mkdirSync(folder);
  try {
    const ws = initialWorkspace(); const p = newProject('blank', 'Standalone'); p.root_dir = folder; ws.projects = [p];
    p.environment_sets = [{ id: 'step-env', name: 'StepEnv', scope: 'local', autoLoad: false, values: { DTS_TEST_VALUE: 'literal %PATH% ! ^ & < > ( )' } }];
    const commands = ['echo FIRST:"%DTS_TEST_VALUE%"\necho FIRST_DIR:%CD%', 'echo SECOND:%DTS_TEST_VALUE%', 'echo LAST'];
    p.flows[0].steps = commands.map((command, i) => { const step = newStep('step-' + i); if ('command' in step.step_config.body.config) { step.step_config.body.config.kind = 'Cmd'; step.step_config.body.config.command = command; step.step_config.body.config.environment_set_ids = i === 0 ? ['step-env'] : []; } return step; });
    const ids = p.flows[0].steps.map(s => s.step_id); p.flows[0].groups = [{ id: 'race', name: 'race', mode: 'parallel-any', step_ids: ids.slice(0, 2) }, { id: 'next', name: 'next', mode: 'sequence', step_ids: ids.slice(2) }];
    const pack = createPackage(ws, { kind: 'project', ids: [p.project_id] }); const bundle = buildScriptBundle(pack, 'cmd'); assert.equal(bundle.files.length, 1);
    const file = join(folder, bundle.files[0].path); writeFileSync(file, bundle.files[0].content, 'utf8');
    assert.ok(!bundle.files[0].content.includes('DEVTOOLSPACE_NODE_PAYLOAD')); assert.ok(!bundle.files[0].content.includes('node -e'));
    if (process.platform === 'win32') { const run = spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', file], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      assert.equal(run.status, 0, run.stdout + '\n' + run.stderr); assert.ok(run.stdout.indexOf('FIRST:') < run.stdout.indexOf('SECOND:')); assert.ok(run.stdout.indexOf('SECOND:') < run.stdout.indexOf('LAST'));
      assert.ok(run.stdout.toLowerCase().includes(('FIRST_DIR:' + folder).toLowerCase()), run.stdout); assert.ok(run.stdout.includes('SECOND:\r\n')); }
  } finally { assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep)); rmSync(root, { recursive: true, force: true }); }
});
