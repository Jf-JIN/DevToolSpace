import {moveToTarget} from '../src/utils/drag-order.ts';
import { builtinSnapshot } from '../src/utils/builtin-variables.ts';
import { remapOutputReferences, outputReferences } from '../src/utils/step-exports.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {newProject,newStep} from '../src/api/mock/factories.ts';
import {workspaceChanges,equivalentWorkspaceValue,submittedWorkspaceMatches,composeWorkspaceChanges} from '../src/utils/workspace-changes.ts';
import {duplicateFlow} from '../src/utils/ui-model.ts';
import {moveGroupStep,reorderStep} from '../src/utils/group-editor.ts';
import {buildPreviewPlan} from '../src/api/mock/plan.ts';
const reverse=(value:unknown):unknown=>Array.isArray(value)?value.map(reverse):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reverse(v)])):value;
function workspace(){const project=newProject('local','测试');return {schema_version:1,revision:1,projects:[project],settings:{max_concurrent:3,environments:[{name:'开发环境',protected:false}]}};}
test('native serialization object key order cannot keep already saved steps dirty',()=>{const saved=workspace(),draft=structuredClone(saved);draft.projects[0].flows[0].steps.forEach(s=>s.name+='修改');const keys=workspaceChanges(saved,draft).map(c=>c.key),candidate=composeWorkspaceChanges(saved,draft,keys),native=reverse(candidate) as typeof candidate;assert.ok(equivalentWorkspaceValue(candidate,native));assert.equal(workspaceChanges(native,draft).length,0);assert.ok(submittedWorkspaceMatches(candidate,native));assert.equal(submittedWorkspaceMatches(candidate,{...native,projects:[]}),false);});
test('selected saving preserves unrelated edits and serializable groups',()=>{const saved=workspace(),draft=structuredClone(saved),flow=draft.projects[0].flows[0];flow.groups=[{id:'group',name:'组',mode:'sequence',step_ids:flow.steps.map(s=>s.step_id)}];flow.steps[0].name='改一步';const key='step:'+flow.steps[0].step_id;const partial=composeWorkspaceChanges(saved,draft,[key]);assert.equal(partial.projects[0].flows[0].groups,undefined);assert.equal(partial.projects[0].flows[0].steps[0].name,'改一步');const all=composeWorkspaceChanges(saved,draft,workspaceChanges(saved,draft).map(c=>c.key));assert.deepEqual(all.projects[0].flows[0].groups,flow.groups);});
test('disabled steps may run explicitly without enabling the saved definition',()=>{const ws=workspace(),p=ws.projects[0],flow=p.flows[0],step=flow.steps[1];step.enabled=false;const plan=buildPreviewPlan(ws,{kind:'step',projectId:p.project_id,flowId:flow.flow_id,stepId:step.step_id,includeDependencies:false});assert.equal(plan.order.length,1);assert.equal(step.enabled,false);assert.ok(plan.steps[plan.order[0]].name.includes(step.name));});
test('step move and drag update visible group order and underlying saved array together',()=>{const p=newProject('local','排序'),f=p.flows[0],ids=f.steps.map(s=>s.step_id);moveGroupStep(f,ids[2],-1);assert.deepEqual(f.steps.map(s=>s.step_id),[ids[0],ids[2],ids[1]]);assert.deepEqual(f.groups![0].step_ids,f.steps.map(s=>s.step_id));reorderStep(f,ids[1],ids[0]);assert.deepEqual(f.steps.map(s=>s.step_id),[ids[1],ids[0],ids[2]]);});
test('flow copy preserves every explicit group and remaps all members',()=>{const p=newProject('local','复制'),f=p.flows[0];f.groups=[{id:'parallel',name:'并行组',mode:'parallel-any',step_ids:f.steps.slice(0,2).map(s=>s.step_id)},{id:'last',name:'结束',mode:'sequence',step_ids:[f.steps[2].step_id]}];const copy=duplicateFlow(p,f.flow_id);assert.deepEqual(copy.groups!.map(g=>[g.name,g.mode]),f.groups.map(g=>[g.name,g.mode]));assert.ok(copy.groups!.every(g=>g.step_ids.every(id=>copy.steps.some(s=>s.step_id===id))));assert.ok(copy.groups!.every(g=>!f.groups!.some(original=>original.id===g.id)));});

test('built-in values have requested formats and remain identical throughout a single plan',()=>{
 const vars=builtinSnapshot();assert.match(vars['sys.uuid'],/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);assert.match(vars['sys.uuid_compact'],/^[0-9a-f]{32}$/);assert.match(vars['sys.ulid'],/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);assert.match(vars['sys.random_hex'],/^[0-9a-f]{16}$/);assert.ok(BigInt(vars['sys.random_u64'])>=0n);
 const ws=workspace();ws.projects[0].flows[0].steps.forEach(s=>{if('command'in s.step_config.body.config)s.step_config.body.config.command='echo ${sys.random_hex}:${sys.random_hex}';});const plan=buildPreviewPlan(ws,[ws.projects[0].project_id]);const commands=Object.values(plan.units).map(u=>'command'in u.config.body.config?u.config.body.config.command:'');assert.equal(new Set(commands).size,1);const parts=commands[0].slice(5).split(':');assert.equal(parts[0],parts[1]);
});
test('output references add dependencies, validate exports and copy with new IDs',()=>{
 const ws=workspace(),p=ws.projects[0],f=p.flows[0],[a,b]=f.steps;f.groups=undefined;f.steps=[b,a];a.depends_on=[];b.depends_on=[];a.exports=[{name:'value',source:'stdout',field:'',pattern:'',group:0,trim:true}];if('command'in b.step_config.body.config)b.step_config.body.config.command='echo ${steps.'+a.step_id+'.value}';const plan=buildPreviewPlan(ws,[p.project_id]);assert.deepEqual(plan.dependencies[b.step_id],[a.step_id]);const copy=duplicateFlow(p,f.flow_id);const source=copy.steps.find(s=>s.exports?.length)!;const target=copy.steps.find(s=>!s.exports?.length)!;assert.ok(JSON.stringify(target.step_config.body).includes('steps.'+source.step_id+'.value'));assert.deepEqual(outputReferences('$${steps.escaped.value} ${steps.real.value}'),[{stepId:'real',name:'value'}]);assert.equal(remapOutputReferences('$${steps.real.value}',new Map([['real','new']])),'$${steps.real.value}');
});

test('removing optional properties is saved and empty serde defaults do not cause false mismatch',()=>{
 const saved=workspace();saved.projects[0].environment_sets=[{id:'env',name:'env',scope:'both',autoLoad:true,values:{}}];saved.projects[0].flows[0].groups=[{id:'g',name:'g',mode:'sequence',step_ids:saved.projects[0].flows[0].steps.map(s=>s.step_id)}];const draft=structuredClone(saved);delete draft.projects[0].environment_sets;delete draft.projects[0].flows[0].groups;const submitted=composeWorkspaceChanges(saved,draft,workspaceChanges(saved,draft).map(c=>c.key));assert.equal(submitted.projects[0].environment_sets,undefined);assert.equal(submitted.projects[0].flows[0].groups,undefined);assert.ok(submittedWorkspaceMatches({environment_sets:[],server_refs:{}},{}));assert.equal(submittedWorkspaceMatches({projects:[]},{}),false);
});

test('native default fields and empty derived server maps do not reappear as new unsaved edits',()=>{
 const raw=workspace(),normalized=structuredClone(raw);for(const p of normalized.projects){p.favorite=false;p.project_group='';p.environment_sets=[];p.server_refs={};p.flows.forEach(f=>f.steps.forEach(s=>{s.exports=[];}));}normalized.servers=[];normalized.settings.project_groups=[];assert.deepEqual(workspaceChanges(raw,normalized),[]);
});

test('dragging down onto an adjacent or final item actually moves it down',()=>{
 const items=['a','b','c'];moveToTarget(items,'a','b',x=>x);assert.deepEqual(items,['b','a','c']);moveToTarget(items,'b','c',x=>x);assert.deepEqual(items,['a','c','b']);moveToTarget(items,'b','a',x=>x);assert.deepEqual(items,['b','a','c']);
 const f=newProject('local','移动').flows[0],ids=f.steps.map(s=>s.step_id);reorderStep(f,ids[0],ids[2]);assert.equal(f.steps.at(-1)!.step_id,ids[0]);
});
