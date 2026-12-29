import assert from 'node:assert/strict';
import test from 'node:test';
import { ansiLogChunks, stripAnsi } from '../src/utils/ansi.ts';
import { newStep, newProject } from '../src/api/mock/factories.ts';
import { duplicateFlow } from '../src/utils/ui-model.ts';
import type { LogEntry } from '../src/types/index';
const log = (text: string, stream: LogEntry['stream'] = 'Stdout', task = 'a'): LogEntry => ({ text, stream, task_id: task, timestamp: '2026-12-26T12:34:56Z' });
const plain = (logs: LogEntry[]) => stripAnsi(ansiLogChunks(logs).join(''));
test('timestamps prefix complete logical lines instead of arbitrary stream chunks', () => {
  const text = plain([log('read'),log('ing\nfirst\nsec'),log('ond\r\n')]);
  assert.match(text, /^\[\d\d:\d\d:\d\d\] reading\r\n\[\d\d:\d\d:\d\d\] first\r\n\[\d\d:\d\d:\d\d\] second\r\n$/);
  const chunks = ansiLogChunks([log('read'),log('ing\n')]); assert.deepEqual(chunks.slice(0,1),ansiLogChunks([log('read')]));
});
test('prompts, input notices and separate tasks cannot join in the middle of a timestamp', () => {
  const text = plain([log('Password: '),log('已发送输入\n','System'),log('*\r\n'),log('left','Stdout','a'),log('right\n','Stdout','b')]);
  assert.equal(text.trim().split('\r\n').length,5);
  for(const line of text.trim().split('\r\n')) assert.match(line,/^\[\d\d:\d\d:\d\d\] /);
});
test('carriage return and cursor rewrites cannot overwrite prefixes; split ANSI colors survive', () => {
  const chunks = ansiLogChunks([log('\x1b[3'),log('2mGreen\r'),log('\n\x1b[2K\x1b[1GDone\n')]);
  assert.ok(chunks.join('').includes('\x1b[32mGreen'));
  assert.equal(stripAnsi(chunks.join('')).trim().split('\r\n').length,2);
  assert.ok(!chunks.join('').includes('\x1b[2K'));
});

test('progress carriage returns rewrite the current row instead of appending lines', () => {
  const logs = [log('Reading package lists... 0%'),log('\rReading package lists... 53%'),log('\r\x1b[2KReading package lists... Done\r'),log('\nNext\n')];
  const chunks = ansiLogChunks(logs);
  assert.deepEqual(chunks.slice(0,2),ansiLogChunks(logs.slice(0,2)));
  assert.ok(chunks[1].includes('\x1b8\x1b[0J'));
  assert.equal((chunks.join('').match(/\r\n/g)??[]).length,2);
  assert.ok(!chunks[0].includes('\r\n'));
});

test('a late progress refresh cannot restore a previous stream over another command', () => {
  const chunks = ansiLogChunks([log('Progress 0%\r'),log('notice\n','System'),log('Progress 50%\r'),log('other\n','Stdout','b'),log('Progress Done\n')]);
  assert.ok(!chunks[2].includes('\x1b8'));assert.ok(!chunks[4].includes('\x1b8'));
  assert.match(stripAnsi(chunks.join('')),/Progress 0%\r\n.*notice\r\n.*Progress 50%\r\n.*other\r\n.*Progress Done\r\n/);
});
test('new steps and built-in project templates have no execution timeout by default', () => {
  assert.equal(newStep().step_config.policy.timeout,0);
  for (const kind of ['local','deploy']) for (const flow of newProject(kind,'测试').flows) for (const step of flow.steps) assert.equal(step.step_config.policy.timeout,0);
});

test('flow copies remap steps, groups and configs while preserving external project references', () => {
  const project = newProject('deploy','复制测试'), original = project.flows[0];
  original.depends_on = ['external-flow'];
  original.steps[0].depends_on = ['external-step'];
  original.targets = { mode: 'selected', bindingIds: [project.ssh_bindings[0].binding_id] };
  original.groups = [{ id:'group', name:'并行', mode:'parallel-all', step_ids:original.steps.slice(0,2).map(step=>step.step_id) }];
  const snapshot = structuredClone(original), copied = duplicateFlow(project,original.flow_id);
  assert.deepEqual(original,snapshot); assert.notEqual(copied.flow_id,original.flow_id);
  assert.equal(project.flows[1],copied); assert.equal(copied.name,original.name+' 副本');
  assert.deepEqual(copied.depends_on,['external-flow']); assert.deepEqual(copied.steps[0].depends_on,['external-step']);
  assert.deepEqual(copied.steps[1].depends_on,[copied.steps[0].step_id]);
  assert.deepEqual(copied.groups![0].step_ids,copied.steps.slice(0,2).map(step=>step.step_id));
  assert.notEqual(copied.groups![0].id,'group'); assert.equal(copied.groups![0].mode,'parallel-all');
  assert.deepEqual(copied.targets,original.targets);
  copied.steps.forEach((step,i)=>{assert.notEqual(step.step_id,original.steps[i].step_id);assert.notEqual(step.step_config.body.config.config_id,original.steps[i].step_config.body.config.config_id);});
  copied.steps[0].name='仅修改副本';assert.deepEqual(original,snapshot);
  assert.equal(duplicateFlow(project,original.flow_id).name,original.name+' 副本 2');
});
