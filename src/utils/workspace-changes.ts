import type { WorkFlow, WorkProject, Workspace } from '../types/index';
import { updateServer } from './ui-model.ts';
export type WorkspaceChange = { key: string; kind: 'settings' | 'server' | 'project' | 'flow' | 'step' | 'project-order' | 'server-order' | 'flow-order'; id: string; name: string; projectId?: string; flowId?: string; operation: '新增' | '修改' | '删除' };
export const CHANGE_LABEL = { settings: '设置', server: '服务器', project: '项目', flow: '流程', step: '步骤', 'project-order': '排序', 'server-order': '排序', 'flow-order': '排序' };
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([key,v])=>{
    if(v===undefined)return false;
    if(['exports','environment_sets','project_groups','servers'].includes(key)&&Array.isArray(v)&&!v.length)return false;
    if(['server_refs','execution_env'].includes(key)&&v&&typeof v==='object'&&!Object.keys(v).length)return false;
    if(key==='favorite'&&v===false||key==='project_group'&&v==='')return false;
    return true;
  }).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,canonical(v)]));
  return value;
}
export const equivalentWorkspaceValue = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
/** Server-added defaults are allowed, but submitted values may not disappear or change. */
export function submittedWorkspaceMatches(submitted: unknown, saved: unknown, key = ''): boolean {
  if (submitted === null && saved === undefined) return true;
  if(saved===undefined&&['environment_sets','exports','servers','project_groups'].includes(key)&&Array.isArray(submitted)&&!submitted.length)return true;
  if(saved===undefined&&['server_refs','execution_env'].includes(key)&&submitted&&typeof submitted==='object'&&!Object.keys(submitted).length)return true;
  if (Array.isArray(submitted)) return Array.isArray(saved) && submitted.length === saved.length && submitted.every((v,i)=>submittedWorkspaceMatches(v,saved[i]));
  if (submitted && typeof submitted === 'object') return Boolean(saved && typeof saved === 'object' && !Array.isArray(saved) && Object.entries(submitted).filter(([,v])=>v!==undefined).every(([key,v])=>submittedWorkspaceMatches(v,(saved as Record<string,unknown>)[key],key)));
  return submitted === saved;
}
const equal = equivalentWorkspaceValue;
function projectProps(p: WorkProject) { const { flows: _flows, ssh_bindings, ...props } = p; return { ...props, bindingIds: ssh_bindings.map(b => b.binding_id) }; }
function flowProps(f: WorkFlow) { const { steps, ...props } = f; return { ...props, stepIds: steps.map(s => s.step_id) }; }
export function workspaceChanges(saved: Workspace, draft: Workspace): WorkspaceChange[] {
  const changes: WorkspaceChange[] = [];
  const push = (kind: WorkspaceChange['kind'], id: string, before: unknown, after: unknown, name: string, projectId?: string, flowId?: string) => {
    if (!equal(before, after)) changes.push({ key: `${kind}:${id}`, kind, id, name, projectId, flowId, operation: before === undefined ? '新增' : after === undefined ? '删除' : '修改' });
  };
  push('settings', 'global', saved.settings, draft.settings, '应用设置');
  const expectedOrder = [...saved.projects.filter(p => draft.projects.some(d => d.project_id === p.project_id)), ...draft.projects.filter(p => !saved.projects.some(s => s.project_id === p.project_id))].map(p => p.project_id);
  push('project-order', 'global', expectedOrder, draft.projects.map(p => p.project_id), '项目顺序');
  const savedServers = saved.servers ?? [], draftServers = draft.servers ?? [];
  const expectedServers = [...savedServers.filter(s => draftServers.some(d => d.binding_id === s.binding_id)), ...draftServers.filter(d => !savedServers.some(s => s.binding_id === d.binding_id))].map(s => s.binding_id);
  push('server-order', 'global', expectedServers, draftServers.map(s => s.binding_id), '服务器顺序');
  for (const id of new Set([...(saved.servers ?? []), ...(draft.servers ?? [])].map(s => s.binding_id))) {
    const old = saved.servers?.find(s => s.binding_id === id), next = draft.servers?.find(s => s.binding_id === id);
    push('server', id, old, next, next?.name ?? old!.name);
  }
  for (const id of new Set([...saved.projects, ...draft.projects].map(p => p.project_id))) {
    const old = saved.projects.find(p => p.project_id === id), next = draft.projects.find(p => p.project_id === id);
    if (!old || !next) { push('project', id, old, next, next?.name ?? old!.name, id); continue; }
    const expectedFlows = [...old.flows.filter(f => next.flows.some(d => d.flow_id === f.flow_id)), ...next.flows.filter(f => !old.flows.some(s => s.flow_id === f.flow_id))].map(f => f.flow_id);
    push('flow-order', id, expectedFlows, next.flows.map(f => f.flow_id), '流程顺序', id);
    push('project', id, projectProps(old), projectProps(next), next.name, id);
    for (const fid of new Set([...old.flows, ...next.flows].map(f => f.flow_id))) {
      const a = old.flows.find(f => f.flow_id === fid), b = next.flows.find(f => f.flow_id === fid);
      if (!a || !b) { push('flow', fid, a, b, b?.name ?? a!.name, id, fid); continue; }
      push('flow', fid, flowProps(a), flowProps(b), b.name, id, fid);
      for (const sid of new Set([...a.steps, ...b.steps].map(s => s.step_id))) {
        const x = a.steps.find(s => s.step_id === sid), y = b.steps.find(s => s.step_id === sid);
        push('step', sid, x, y, y?.name ?? x!.name, id, fid);
      }
    }
  }
  return changes;
}
export function composeWorkspaceChanges(saved: Workspace, draft: Workspace, keys: string[]): Workspace {
  const result = structuredClone(saved); const selected = workspaceChanges(saved, draft).filter(c => keys.includes(c.key));
  for (const item of selected) {
    if (item.kind === 'settings') { result.settings = structuredClone(draft.settings); continue; }
    if (item.kind === 'project-order' || item.kind === 'server-order' || item.kind === 'flow-order') continue;
    if (item.kind === 'server') { result.servers = result.servers?.filter(s => s.binding_id !== item.id) ?? []; const server = draft.servers?.find(s => s.binding_id === item.id); if (server) result.servers.push(structuredClone(server)); continue; }
    const source = draft.projects.find(p => p.project_id === item.projectId);
    const dest = result.projects.find(p => p.project_id === item.projectId);
    if (item.kind === 'project') {
      if (!source) result.projects = result.projects.filter(p => p.project_id !== item.id);
      else if (!dest) result.projects.push(structuredClone(source));
      else { const { flows: _flows, ...properties } = source; Object.keys(dest).forEach(key=>{if(key!=='flows')delete(dest as unknown as Record<string,unknown>)[key];}); Object.assign(dest, structuredClone(properties)); }
      continue;
    }
    if (!dest || !source) throw new Error('请同时选择所属项目的新增项. ');
    const sf = source.flows.find(f => f.flow_id === item.flowId), df = dest.flows.find(f => f.flow_id === item.flowId);
    if (item.kind === 'flow') {
      if (!sf) dest.flows = dest.flows.filter(f => f.flow_id !== item.id);
      else if (!df) dest.flows.push(structuredClone(sf));
      else { const { steps: _steps, ...properties } = sf; Object.keys(df).forEach(key=>{if(key!=='steps')delete(df as unknown as Record<string,unknown>)[key];}); Object.assign(df, structuredClone(properties)); }
    } else {
      if (!df || !sf) throw new Error('请同时选择所属流程的新增项. ');
      df.steps = df.steps.filter(s => s.step_id !== item.id); const step = sf.steps.find(s => s.step_id === item.id); if (step) df.steps.push(structuredClone(step));
    }
  }
  const order = selected.some(c => c.kind === 'project-order') ? draft.projects : saved.projects;
  const projectPositions = new Map(order.map((p,i) => [p.project_id,i]));
  result.projects.sort((a,b) => (projectPositions.get(a.project_id) ?? Number.MAX_SAFE_INTEGER) - (projectPositions.get(b.project_id) ?? Number.MAX_SAFE_INTEGER));
  const serverOrder = selected.some(c => c.kind === 'server-order') ? draft.servers : saved.servers;
  const serverPositions = new Map(serverOrder?.map((s, i) => [s.binding_id, i]) ?? []);
  result.servers?.sort((a,b) => (serverPositions.get(a.binding_id) ?? Number.MAX_SAFE_INTEGER) - (serverPositions.get(b.binding_id) ?? Number.MAX_SAFE_INTEGER));
  for (const project of result.projects) {
    if (Object.values(project.server_refs ?? {}).some(id => !result.servers?.some(s => s.binding_id === id))) throw new Error('项目引用了尚未保存的服务器, 请同时勾选对应服务器更改项. ');
    const source = draft.projects.find(p => p.project_id === project.project_id);
    const savedProject = saved.projects.find(p => p.project_id === project.project_id);
    const flowOrder = !savedProject || selected.some(c => c.kind === 'flow-order' && c.projectId === project.project_id) ? source?.flows : savedProject.flows;
    const flowPositions = new Map(flowOrder?.map((f, i) => [f.flow_id, i]) ?? []);
    project.flows.sort((a,b) => (flowPositions.get(a.flow_id) ?? Number.MAX_SAFE_INTEGER) - (flowPositions.get(b.flow_id) ?? Number.MAX_SAFE_INTEGER));
    for (const flow of project.flows) {
      // Editing a step must not reorder its siblings or commit an unselected flow reorder.
      const old = saved.projects.find(p => p.project_id === project.project_id)?.flows.find(f => f.flow_id === flow.flow_id);
      const order = selected.some(c => c.kind === 'flow' && c.id === flow.flow_id) || !old ? source?.flows.find(f => f.flow_id === flow.flow_id)?.steps : old.steps;
      const positions = new Map(order?.map((s, i) => [s.step_id, i]) ?? []);
      flow.steps.sort((a, b) => (positions.get(a.step_id) ?? 99999) - (positions.get(b.step_id) ?? 99999));
    }
  }
  for (const server of result.servers ?? []) updateServer(result, server);
  return result;
}
export function workspaceTitle(changes: WorkspaceChange[], translate?: (source: string, values?: readonly unknown[]) => string) {
  if (!changes.length) return 'DevToolSpace';
  if (translate) return 'DevToolSpace — ' + translate('未保存') + ': ' + (changes.length === 1 ? `${translate(CHANGE_LABEL[changes[0].kind])}「${changes[0].name}」` : translate('多个({0} 项)', [changes.length]));
  return 'DevToolSpace — 未保存: ' + (changes.length === 1 ? `${CHANGE_LABEL[changes[0].kind]}「${changes[0].name}」` : `多个(${changes.length} 项)`);
}
