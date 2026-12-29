import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newFlow, newStep } from '../src/api/mock/factories.ts';
import { visibleGroups, applyGroup, setGroupMode, moveGroup, moveGroupStep, dissolveGroup } from '../src/utils/group-editor.ts';
import { flowGates } from '../src/utils/execution-groups.ts';
import { saveNativeFile, type SaveDestination, type SaveTransport } from '../src/utils/native-save.ts';

function chain() {
  const flow = newFlow('编排'); flow.steps = [1, 2, 3, 4, 5].map(n => newStep('步骤 ' + n));
  flow.steps.forEach((s, i) => { if (i) s.depends_on = [flow.steps[i - 1].step_id]; }); return flow;
}
test('existing sequential and parallel sections are visible immediately and do not dirty configuration', () => {
  const flow = chain(); const [a, b, c, d, e] = flow.steps; e.depends_on = [c.step_id]; const original = structuredClone(flow);
  const sections = visibleGroups(flow); assert.equal(sections.length, 2); assert.equal(sections[0].mode, 'sequence'); assert.deepEqual(sections[0].step_ids, [a.step_id, b.step_id, c.step_id]); assert.equal(sections[1].mode, 'parallel-all'); assert.deepEqual(sections[1].step_ids, [d.step_id, e.step_id]); assert.deepEqual(flow, original);
});
test('grouping a selected range retains its position and every member while preserving external prerequisites', () => {
  const flow = chain(); const ids = flow.steps.map(s => s.step_id); flow.steps[2].depends_on.push('other-flow-step');
  applyGroup(flow, { id: 'group-one', name: '上传与重启', mode: 'parallel-all', step_ids: ids.slice(2, 4) });
  assert.deepEqual(flow.groups!.map(g => g.step_ids), [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4)]); assert.deepEqual(flow.steps[2].depends_on, ['other-flow-step']); assert.ok(flow.steps.filter((_, i) => i !== 2).every(s => !s.depends_on.length));
  assert.equal(new Set(flow.groups!.flatMap(g => g.step_ids)).size, flow.steps.length);
});
test('inline switching to parallel-any creates an any gate for the next group without stale all-dependencies', () => {
  const flow = chain(); const ids = flow.steps.map(s => s.step_id); applyGroup(flow, { id: 'parallel', name: '并行组', mode: 'parallel-all', step_ids: ids.slice(1, 4) });
  const target = flow.groups!.find(g => g.mode === 'parallel-all')!; setGroupMode(flow, target.id, 'parallel-any');
  const gates = flowGates(flow); assert.deepEqual(gates[ids[4]], [{ mode: 'any', step_ids: ids.slice(1, 4) }]); assert.ok(flow.steps.every(s => !s.depends_on.length));
});
test('editing group membership releases unchecked steps beside the edited group', () => {
  const flow = chain(); const ids = flow.steps.map(s => s.step_id); applyGroup(flow, { id: 'a', name: '组 A', mode: 'parallel-all', step_ids: ids.slice(1, 4) });
  const current = flow.groups!.find(g => g.name === '组 A')!; applyGroup(flow, { ...current, name: '调整后', step_ids: [ids[1], ids[4]] }, current.id);
  const groups = flow.groups!; assert.equal(groups.find(g => g.name === '调整后')!.mode, 'parallel-all'); assert.deepEqual(groups.flatMap(g => g.step_ids), [ids[0], ids[1], ids[4], ids[2], ids[3]]); assert.equal(new Set(groups.flatMap(g => g.step_ids)).size, 5);
});
test('group and member reordering update execution order and keep all step data', () => {
  const flow = chain(); const snapshot = structuredClone(flow.steps); const ids = flow.steps.map(s => s.step_id); applyGroup(flow, { id: 'pair', name: '一组', mode: 'sequence', step_ids: ids.slice(1, 3) });
  const group = flow.groups!.find(g => g.name === '一组')!; moveGroupStep(flow, ids[2], -1); assert.deepEqual(group.step_ids, ids.slice(1, 3));
  assert.deepEqual(flow.groups!.find(g => g.name === '一组')!.step_ids, [ids[2], ids[1]]); moveGroup(flow, group.id, -1);
  assert.deepEqual(flow.groups![0].step_ids, [ids[2], ids[1]]); assert.deepEqual(flow.steps.map(s=>s.step_id),flow.groups!.flatMap(g=>g.step_ids)); for(const step of flow.steps)assert.deepEqual(step.step_config,snapshot.find(s=>s.step_id===step.step_id)!.step_config);
});
test('dissolving a group restores adjacent sequential steps instead of moving them to the flow end', () => {
  const flow = chain(); const ids = flow.steps.map(s => s.step_id); applyGroup(flow, { id: 'pair', name: '并行', mode: 'parallel-any', step_ids: ids.slice(1, 4) });
  const group = flow.groups!.find(g => g.name === '并行')!; dissolveGroup(flow, group.id); assert.deepEqual(flow.groups!.flatMap(g => g.step_ids), ids); assert.ok(flow.groups!.every(g => g.mode === 'sequence'));
});
test('new ungrouped steps remain visible after configured groups and invalid graphs remain editable', () => {
  const flow = chain(); const first = visibleGroups(flow)[0]; setGroupMode(flow, first.id, 'parallel-all'); const appended = newStep('追加'); flow.steps.push(appended);
  assert.deepEqual(visibleGroups(flow).at(-1)!.step_ids, [appended.step_id]); const cycle = chain(); cycle.steps[0].depends_on = [cycle.steps[4].step_id]; assert.equal(visibleGroups(cycle).flatMap(g => g.step_ids).length, 5);
});

function pending<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; }
function transport() {
  const selection = pending<SaveDestination | null>(); const writes: string[] = [], discarded: string[] = [];
  const io: SaveTransport = { choose: () => selection.promise, write: async ticket => { writes.push(ticket); }, discard: async ticket => { discarded.push(ticket); } };
  return { selection, writes, discarded, io };
}
test('native export selects a destination before sending any file contents', async () => {
  const { io, selection, writes } = transport(); const stages: string[] = [];
  const task = saveNativeFile(io, 'scripts.zip', new Uint8Array([0x50, 0x4b, 0]), { onStage: stage => stages.push(stage) });
  await Promise.resolve(); assert.deepEqual(writes, []); assert.deepEqual(stages, ['selecting']); selection.resolve({ ticket: 'chosen', path: 'C:/exports/scripts.zip' }); assert.equal(await task, 'C:/exports/scripts.zip'); assert.deepEqual(writes, ['chosen']); assert.deepEqual(stages, ['selecting', 'writing']);
});
test('cancelled native export returns immediately and discards a late dialog choice without writing', async () => {
  const { io, selection, writes, discarded } = transport(); const controller = new AbortController(); const task = saveNativeFile(io, 'x.zip', new Uint8Array([1]), { signal: controller.signal });
  await Promise.resolve(); controller.abort(); await assert.rejects(task, error => (error as Error).name === 'AbortError'); selection.resolve({ ticket: 'late', path: 'C:/late.zip' }); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(writes, []); assert.deepEqual(discarded, ['late']);
});
test('a cancel or failed system dialog never proceeds to writing and can be retried', async () => {
  const { io, selection, writes } = transport(); const task = saveNativeFile(io, 'x.zip', new Uint8Array([1])); selection.resolve(null); assert.equal(await task, null); assert.deepEqual(writes, []);
  const failed = transport(); const other = saveNativeFile(failed.io, 'x.zip', new Uint8Array([1])); failed.selection.reject(new Error('窗口创建失败')); await assert.rejects(other, /窗口创建失败/); assert.deepEqual(failed.writes, []);
  const again = transport(); const retry = saveNativeFile(again.io, 'x.zip', new Uint8Array([1])); again.selection.resolve({ ticket: 'retry', path: 'C:/retry.zip' }); assert.equal(await retry, 'C:/retry.zip');
});
test('cancellation before opening and on selection completion cannot leave a writable destination', async () => {
  const first = transport(); const aborted = new AbortController(); aborted.abort(); await assert.rejects(saveNativeFile(first.io, 'x', new Uint8Array(), { signal: aborted.signal }), /取消/); assert.deepEqual(first.writes, []);
  const second = transport(); const controller = new AbortController(); const task = saveNativeFile(second.io, 'x', new Uint8Array(), { signal: controller.signal }); second.selection.resolve({ ticket: 'race', path: 'C:/race' }); controller.abort(); await assert.rejects(task, /取消/); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(second.writes, []);
});
test('write errors propagate while an already committed write completes exactly once', async () => {
  const first = transport(); first.io.write = async () => { throw new Error('磁盘写入失败'); }; const task = saveNativeFile(first.io, 'x', new Uint8Array()); first.selection.resolve({ ticket: 'fail', path: 'C:/fail' }); await assert.rejects(task, /磁盘/);
  const second = transport(); const commit = pending<void>(); second.io.write = async ticket => { second.writes.push(ticket); await commit.promise; }; const controller = new AbortController(); const other = saveNativeFile(second.io, 'x', new Uint8Array(), { signal: controller.signal }); second.selection.resolve({ ticket: 'committed', path: 'C:/done' }); await new Promise(resolve => setImmediate(resolve)); controller.abort(); commit.resolve(); assert.equal(await other, 'C:/done'); assert.deepEqual(second.writes, ['committed']);
});
