import type { RunSelection, Workspace } from '../types/index';
import { duplicateProject } from '../api/mock/factories.ts';
import { validateWorkspace } from '../api/mock/plan.ts';
import { normalizeServers, selectServer } from './ui-model.ts';
import { previewId as id } from './id.ts';
import { flowGates } from './execution-groups.ts';
export type ExchangeKind = 'project' | 'flow' | 'step';
export type ExchangeRequest = { direction: 'import' | 'export'; kind: ExchangeKind; projectId?: string; flowId?: string; stepId?: string };
export type ExchangeScope = { kind: 'project'; ids: string[] } | { kind: 'flow'; projectId: string; ids: string[] } | { kind: 'step'; projectId: string; flowId: string; ids: string[] };
export type ExchangePackage = { format: 'DevToolSpace'; version: 1; kind: ExchangeKind; workspace: Workspace; omitted_dependencies: string[] };
export function requestExchange(request: ExchangeRequest) { window.dispatchEvent(new CustomEvent('devtoolspace-exchange', { detail: request })); }
export function createPackage(workspace: Workspace, scope: ExchangeScope, includeDependencies = true): ExchangePackage {
  const wanted = new Set<string>(); const flows = new Set<string>(); const projects = new Set<string>();
  for (const project of workspace.projects) {
    if (scope.kind === 'project' && scope.ids.includes(project.project_id)) { projects.add(project.project_id); project.flows.forEach(f => { flows.add(f.flow_id); f.steps.forEach(s => wanted.add(s.step_id)); }); }
    if (scope.kind !== 'project' && scope.projectId === project.project_id) for (const flow of project.flows) {
      if ((scope.kind === 'flow' && scope.ids.includes(flow.flow_id)) || (scope.kind === 'step' && scope.flowId === flow.flow_id)) {
        projects.add(project.project_id); flows.add(flow.flow_id); flow.steps.filter(s => scope.kind === 'flow' || scope.ids.includes(s.step_id)).forEach(s => wanted.add(s.step_id));
      }
    }
  }
  if (!projects.size || !scope.ids.length) throw new Error('请选择要导出的内容. ');
  const visit = () => { let changed = false;
    for (const p of workspace.projects) for (const f of p.flows) if (flows.has(f.flow_id)) {
      const dependencies = f.steps.filter(s => wanted.has(s.step_id)).flatMap(s => [...s.depends_on, ...(flowGates(f)[s.step_id] ?? []).flatMap(g => g.step_ids)]);
      for (const dep of f.depends_on) for (const owner of workspace.projects) {
        const predecessor = owner.flows.find(flow => flow.flow_id === dep); if (!predecessor) continue;
        if (!flows.has(dep)) changed = true; flows.add(dep); projects.add(owner.project_id); dependencies.push(...predecessor.steps.map(s => s.step_id));
      }
      dependencies.forEach(dep => { if (!wanted.has(dep)) { wanted.add(dep); changed = true; } });
    }
    for (const p of workspace.projects) for (const f of p.flows) if (f.steps.some(s => wanted.has(s.step_id))) { if (!flows.has(f.flow_id)) changed = true; flows.add(f.flow_id); projects.add(p.project_id); }
    return changed;
  };
  if (includeDependencies) while (visit()) { /* finite object graph, cycles retained for validation */ }
  const omitted: string[] = []; const copy = structuredClone(workspace); copy.revision = 1;
  copy.projects = copy.projects.filter(p => projects.has(p.project_id));
  for (const p of copy.projects) {
    p.flows = p.flows.filter(f => flows.has(f.flow_id));
    for (const f of p.flows) {
      const originalGates = flowGates(f);
      for (const step of f.steps.filter(s => wanted.has(s.step_id))) for (const dep of (originalGates[step.step_id] ?? []).flatMap(g => g.step_ids)) if (!wanted.has(dep)) omitted.push(dep);
      f.depends_on = f.depends_on.filter(dep => { if (!flows.has(dep)) omitted.push(dep); return flows.has(dep); });
      f.steps = f.steps.filter(s => wanted.has(s.step_id));
      f.groups = f.groups?.map(g => ({ ...g, step_ids: g.step_ids.filter(s => wanted.has(s)) })).filter(g => g.step_ids.length);
      for (const s of f.steps) s.depends_on = s.depends_on.filter(dep => { if (!wanted.has(dep)) omitted.push(dep); return wanted.has(dep); });
    }
  }
  const refs = new Set(copy.projects.flatMap(p => Object.values(p.server_refs ?? {}))); copy.servers = copy.servers?.filter(s => refs.has(s.binding_id));
  return { format: 'DevToolSpace', version: 1, kind: scope.kind, workspace: copy, omitted_dependencies: [...new Set(omitted)] };
}
export function parsePackage(text: string): ExchangePackage {
  if (text.length > 16 * 1024 * 1024) throw new Error('配置文件超过 16 MiB. ');
  let value: ExchangePackage; try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('文件不是有效的 JSON. '); }
  if (!value || value.format !== 'DevToolSpace' || value.version !== 1 || !['project', 'flow', 'step'].includes(value.kind)) throw new Error('请选择 DevToolSpace 项目、流程或步骤配置包(版本 1). ');
  validateWorkspace(value.workspace); return value;
}
function unique(name: string, names: string[]) { const base = name.slice(0, 52); let next = name; let n = 2; while (names.includes(next)) next = `${base} (${n++})`; return next; }
export function importPackage(workspace: Workspace, pack: ExchangePackage, destination?: { projectId: string; flowId?: string }): { workspace: Workspace; projectId: string; flowId?: string; notices: string[] } {
  const next = structuredClone(workspace); const notices: string[] = [];
  const allIds = new Map(pack.workspace.projects.flatMap(p => [p.project_id, ...p.ssh_bindings.map(b => b.binding_id), ...p.flows.flatMap(f => [f.flow_id, ...f.steps.map(s => s.step_id)])]).map(key => [key, id()]));
  const copies = pack.workspace.projects.map(source => { const p = duplicateProject(source, allIds); p.name = source.name; p.server_refs = {}; return p; });
  let selectedProject = '', selectedFlow: string | undefined;
  if (pack.kind === 'project') for (const p of copies) {
    p.name = unique(p.name, next.projects.map(p => p.name));
    if (!next.settings.environments.some(e => e.name === p.environment)) { const env = pack.workspace.settings.environments.find(e => e.name === p.environment)!; next.settings.environments.push(structuredClone(env)); }
    next.projects.push(p); selectedProject ||= p.project_id;
  } else {
    const target = next.projects.find(p => p.project_id === destination?.projectId); if (!target) throw new Error('请选择目标项目. ');
    const targetFlow = target.flows.find(f => f.flow_id === destination?.flowId); if (pack.kind === 'step' && !targetFlow) throw new Error('请选择目标流程. ');
    selectedProject = target.project_id; selectedFlow = targetFlow?.flow_id;
    for (const p of copies) {
      const bindingMap = new Map<string, string>();
      for (const binding of p.ssh_bindings) {
        next.servers ??= [];
        const endpoint = (config: typeof binding.config) => { const { config_id: _id, ...rest } = config; return JSON.stringify(rest); };
        let server = next.servers.find(s => endpoint(s.config) === endpoint(binding.config));
        if (!server) { server = structuredClone(binding); server.binding_id = id(); server.name = unique(server.name, next.servers.map(s => s.name)); next.servers.push(server); }
        bindingMap.set(binding.binding_id, selectServer(target, server));
      }
      for (const [key, value] of Object.entries(p.variables)) { if (key in target.variables && target.variables[key] !== value) notices.push(`保留已有变量: ${key}`); else target.variables[key] = value; }
      for (const step of p.flows.flatMap(f => f.steps)) {
        const body = step.step_config.body;
        if (body.type === 'LocalCommand' || body.type === 'RemoteCommand') body.config.environment_set_ids ??= (p.environment_sets ?? []).filter(set => set.autoLoad && (set.scope === 'both' || set.scope === (body.type === 'LocalCommand' ? 'local' : 'remote'))).map(set => set.id);
      }
      target.environment_sets ??= []; for (const set of p.environment_sets ?? []) { set.name = unique(set.name, target.environment_sets.map(s => s.name)); set.autoLoad = false; target.environment_sets.push(set); }
      const remap = (selection: typeof p.flows[number]['targets']) => { if (selection?.mode === 'selected') selection.bindingIds = selection.bindingIds.map(id => bindingMap.get(id)!); };
      for (const flow of p.flows) {
        remap(flow.targets);
        for (const step of flow.steps) { remap(step.targets); if ('binding_id' in step.step_config.body.config) step.step_config.body.config.binding_id = bindingMap.get(step.step_config.body.config.binding_id) ?? ''; }
        if (pack.kind === 'flow') { flow.name = unique(flow.name, target.flows.map(f => f.name)); target.flows.push(flow); selectedFlow ??= flow.flow_id; }
        else {
          if (flow.groups?.length && !targetFlow!.groups?.length && targetFlow!.steps.length) targetFlow!.groups = [{ id: id(), name: '现有步骤', mode: 'parallel-all', step_ids: targetFlow!.steps.map(s => s.step_id) }];
          for (const step of flow.steps) {
            if (step.targets?.mode !== 'selected' && flow.targets?.mode === 'selected') step.targets = structuredClone(flow.targets);
            for (const dependency of flow.depends_on) { const predecessor = copies.flatMap(p => p.flows).find(f => f.flow_id === dependency); step.depends_on.push(...(predecessor?.steps.map(s => s.step_id) ?? [])); }
          }
          for (const step of flow.steps) { step.name = unique(step.name, targetFlow!.steps.map(s => s.name)); targetFlow!.steps.push(step); }
          if (flow.groups?.length) { targetFlow!.groups ??= []; targetFlow!.groups.push(...flow.groups); }
        }
      }
    }
  }
  const normalized = normalizeServers(next); validateWorkspace(normalized);
  return { workspace: normalized, projectId: selectedProject, flowId: selectedFlow, notices };
}
export function packageSelection(pack: ExchangePackage): RunSelection { return { kind: 'projects', projectIds: pack.workspace.projects.map(p => p.project_id) }; }
