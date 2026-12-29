import assert from 'node:assert/strict';
import test from 'node:test';
import { abortable } from '../src/utils/abortable.ts';
import { initialWorkspace, newStep, newProject, newFlow } from '../src/api/mock/factories.ts';
import { moveProject, sortProjects } from '../src/utils/project-order.ts';
import { workspaceChanges, composeWorkspaceChanges } from '../src/utils/workspace-changes.ts';
import { buildPreviewPlan } from '../src/api/mock/plan.ts';
import { normalizeServers } from '../src/utils/ui-model.ts';
test('cancellation is immediate, consumes late failures, and skips an already aborted operation', async () => {
  let reject!: (error: Error) => void; let cancelled = 0;
  const controller = new AbortController();const task=abortable(() => new Promise((_resolve,failed) => { reject=failed; }),controller.signal,() => cancelled++);
  await Promise.resolve();controller.abort();await assert.rejects(task,e => (e as Error).name === 'AbortError');assert.equal(cancelled,1);reject(new Error('late error'));await Promise.resolve();
  let started=false;await assert.rejects(abortable(async()=>{started=true;},controller.signal));assert.equal(started,false);
});
test('project order is a separately selectable unsaved change', () => {
  const saved=initialWorkspace(),draft=structuredClone(saved);moveProject(draft.projects,draft.projects[1].project_id,-1);draft.projects[0].name='unsaved name';
  assert.ok(workspaceChanges(saved,draft).some(c=>c.kind==='project-order'));
  const reordered=composeWorkspaceChanges(saved,draft,['project-order:global']);assert.deepEqual(reordered.projects.map(p=>p.project_id),draft.projects.map(p=>p.project_id));assert.equal(reordered.projects[0].name,saved.projects[1].name);
  const renamed=composeWorkspaceChanges(saved,draft,[`project:${draft.projects[0].project_id}`]);assert.deepEqual(renamed.projects.map(p=>p.project_id),saved.projects.map(p=>p.project_id));
  sortProjects(draft.projects,'name-asc');assert.equal(draft.projects.length,saved.projects.length);
});
test('a newly created project can be moved before existing projects and saved there',()=>{
  const saved=initialWorkspace(),draft=structuredClone(saved);const project=newProject('blank','new');draft.projects.unshift(project);
  const next=composeWorkspaceChanges(saved,draft,workspaceChanges(saved,draft).map(c=>c.key));assert.equal(next.projects[0].project_id,project.project_id);
});

test('server order saves independently and editing a server preserves unselected order', () => {
  const saved = normalizeServers(initialWorkspace()), draft = structuredClone(saved);
  assert.ok(saved.servers!.length >= 2);
  draft.servers!.reverse();
  const edited = draft.servers![0]; edited.name += ' edited';
  assert.ok(workspaceChanges(saved, draft).some(change => change.key === 'server-order:global'));
  const reordered = composeWorkspaceChanges(saved, draft, ['server-order:global']);
  assert.deepEqual(reordered.servers!.map(s => s.binding_id), draft.servers!.map(s => s.binding_id));
  assert.equal(reordered.servers![0].name, saved.servers!.find(s => s.binding_id === edited.binding_id)!.name);
  const editOnly = composeWorkspaceChanges(saved, draft, [`server:${edited.binding_id}`]);
  assert.deepEqual(editOnly.servers!.map(s => s.binding_id), saved.servers!.map(s => s.binding_id));
  assert.equal(editOnly.servers!.find(s => s.binding_id === edited.binding_id)!.name, edited.name);
  assert.deepEqual(reordered.projects.map(p => p.server_refs), saved.projects.map(p => p.server_refs));
});
test('new command steps allow interaction and zero timeout produces a valid unlimited plan',()=>{
  const step=newStep();assert.equal('interactive' in step.step_config.body.config && step.step_config.body.config.interactive,true);
  const workspace=initialWorkspace();const project=newProject('blank','no limit');project.flows[0].steps=[step];workspace.projects=[project];step.step_config.policy.timeout=0;if('command' in step.step_config.body.config)step.step_config.body.config.command='echo unlimited';
  const plan=buildPreviewPlan(workspace,[project.project_id]);assert.equal(Object.values(plan.units)[0].config.policy.timeout,0);step.step_config.policy.timeout=-1;assert.throws(()=>buildPreviewPlan(workspace,[project.project_id]),/超时/);
});

test('flow ordering is independently saved, survives edits, and preserves dependencies', () => {
  const saved = normalizeServers(initialWorkspace());
  const project = saved.projects[0]; project.flows = [newFlow('A'), newFlow('B'), newFlow('C')];
  project.flows[1].depends_on = [project.flows[0].flow_id];
  const draft = structuredClone(saved), flows = draft.projects[0].flows;
  [flows[0], flows[1]] = [flows[1], flows[0]]; flows[0].name = 'B edited';
  const key = `flow-order:${project.project_id}`;
  assert.ok(workspaceChanges(saved, draft).some(change => change.key === key));
  const reordered = composeWorkspaceChanges(saved, draft, [key]);
  assert.deepEqual(reordered.projects[0].flows.map(f => f.name), ['B', 'A', 'C']);
  assert.deepEqual(reordered.projects[0].flows[0].depends_on, [project.flows[0].flow_id]);
  const editOnly = composeWorkspaceChanges(saved, draft, [`flow:${flows[0].flow_id}`]);
  assert.deepEqual(editOnly.projects[0].flows.map(f => f.name), ['A', 'B edited', 'C']);
  flows.unshift(newFlow('New'));
  const all = composeWorkspaceChanges(saved, draft, workspaceChanges(saved, draft).map(change => change.key));
  assert.deepEqual(all.projects[0].flows.map(f => f.name), ['New', 'B edited', 'A', 'C']);
});
