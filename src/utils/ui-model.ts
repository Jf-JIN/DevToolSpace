import { remapOutputReferences, stepReferences } from './step-exports.ts';
import type { EnvironmentSet, SshBinding, TargetSelection, WorkProject, WorkStep, WorkFlow, Workspace } from '../types/index';
import { previewId as id } from './id.ts';

/** Copy into the same project, retaining its servers and environment groups. */
export function duplicateFlow(project: WorkProject, flowId: string): WorkFlow {
  const index = project.flows.findIndex(flow => flow.flow_id === flowId);
  if (index < 0) throw new Error('流程已不存在. ');
  const copy = structuredClone(project.flows[index]); copy.flow_id = id();
  const base = copy.name.slice(0, 55); let suffix = ' 副本', n = 2;
  while (project.flows.some(flow => flow.name === base + suffix)) suffix = ` 副本 ${n++}`;
  copy.name = base + suffix;
  const steps = new Map(copy.steps.map(step => [step.step_id, id()]));
  const configs = new Map<string, string>();
  copy.steps.forEach(step => {
    step.step_id = steps.get(step.step_id)!;
    step.depends_on = step.depends_on.map(key => steps.get(key) ?? key);
    const config = step.step_config.body.config;
    if (!configs.has(config.config_id)) configs.set(config.config_id, id());
    config.config_id = configs.get(config.config_id)!;
    step.step_config.body=remapOutputReferences(step.step_config.body,steps);
    delete (config as { execution_env?: unknown }).execution_env;
  });
  copy.groups?.forEach(group => { group.id = id(); group.step_ids = group.step_ids.map(key => steps.get(key)!); });
  project.flows.splice(index + 1, 0, copy);
  return copy;
}

export function commandEnvironment(project: WorkProject, local: boolean, selected?: string[]): Record<string, string> {
  const sets = project.environment_sets ?? [];
  if (selected?.some(key => !sets.some(set => set.id === key))) throw new Error('选择的环境变量组已不存在. ');
  const result: Record<string, string> = {};
  for (const set of sets) {
    if (!(selected ? selected.includes(set.id) : set.autoLoad)) continue;
    if (set.scope !== 'both' && set.scope !== (local ? 'local' : 'remote')) {
      if (selected?.includes(set.id)) throw new Error(`环境变量组「${set.name}」不适用于当前执行位置. `);
      continue;
    }
    Object.assign(result, set.values);
  }
  return result;
}
export function validEnvironmentSet(set: EnvironmentSet) {
  return Boolean(set.id && set.name.trim() && ['local', 'remote', 'both'].includes(set.scope) && typeof set.autoLoad === 'boolean'
    && set.values && typeof set.values === 'object' && !Array.isArray(set.values)
    && Object.entries(set.values).every(([key, value]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && typeof value === 'string'));
}
const endpoint = (server: SshBinding) => JSON.stringify([server.name, server.config.host, server.config.port, server.config.username, server.config.auth]);
export function normalizeServers(workspace: Workspace): Workspace {
  const copy = structuredClone(workspace); copy.servers ??= [];
  for (const project of copy.projects) {
    project.server_refs ??= {};
    for (const binding of project.ssh_bindings) {
      let server = copy.servers.find(item => item.binding_id === project.server_refs![binding.binding_id] || endpoint(item) === endpoint(binding));
      if (!server) { server = structuredClone(binding); server.binding_id = id(); copy.servers.push(server); }
      project.server_refs[binding.binding_id] = server.binding_id;
    }
  }
  return copy;
}
export function selectServer(project: WorkProject, server: SshBinding): string {
  project.server_refs ??= {};
  const existing = project.ssh_bindings.find(binding => project.server_refs![binding.binding_id] === server.binding_id);
  if (existing) return existing.binding_id;
  const binding = structuredClone(server); binding.binding_id = id(); binding.env_name = project.environment;
  const base = binding.name; let n = 2;
  while (project.ssh_bindings.some(item => item.name === binding.name)) binding.name = `${base} ${n++}`;
  project.ssh_bindings.push(binding); project.server_refs[binding.binding_id] = server.binding_id;
  return binding.binding_id;
}
export function updateServer(workspace: Workspace, server: SshBinding) {
  workspace.servers ??= [];
  const index = workspace.servers.findIndex(item => item.binding_id === server.binding_id);
  if (index < 0) workspace.servers.push(structuredClone(server)); else workspace.servers[index] = structuredClone(server);
  for (const project of workspace.projects) for (const binding of project.ssh_bindings) {
    if (project.server_refs?.[binding.binding_id] !== server.binding_id) continue;
    binding.name = server.name; binding.config = structuredClone(server.config);
  }
}
export function serverReferences(workspace: Workspace, serverId: string) {
  return workspace.projects.flatMap(project => project.ssh_bindings.filter(binding => project.server_refs?.[binding.binding_id] === serverId).map(binding => ({ project, binding,
    flows: project.flows.filter(flow => flow.targets?.mode === 'selected' && flow.targets.bindingIds.includes(binding.binding_id)),
    steps: project.flows.flatMap(flow => flow.steps).filter(step => step.targets?.mode === 'selected' && step.targets.bindingIds.includes(binding.binding_id)) })));
}
export function removeServer(workspace: Workspace, serverId: string, replacementId?: string) {
  const refs = serverReferences(workspace, serverId);
  const replacement = workspace.servers?.find(server => server.binding_id === replacementId && server.binding_id !== serverId);
  if (refs.some(ref => ref.steps.length || ref.flows.length) && !replacement) throw new Error('该服务器仍被流程或步骤指定, 请选择替代服务器. ');
  for (const { project, binding, steps, flows } of refs) {
    const next = replacement ? selectServer(project, replacement) : '';
    [...steps, ...flows].forEach(item => { if (item.targets?.mode === 'selected') item.targets.bindingIds = [...new Set(item.targets.bindingIds.map(id => id === binding.binding_id ? next : id).filter(Boolean))]; });
    project.flows.flatMap(f => f.steps).forEach(step => { if ('binding_id' in step.step_config.body.config && step.step_config.body.config.binding_id === binding.binding_id) step.step_config.body.config.binding_id = next; });
    project.ssh_bindings = project.ssh_bindings.filter(item => item.binding_id !== binding.binding_id);
    delete project.server_refs?.[binding.binding_id];
  }
  workspace.servers = workspace.servers?.filter(server => server.binding_id !== serverId);
}
export type CopyStepOptions = { projectId: string; flowId: string; bindingId?: string; targets?: TargetSelection; copyVariables: boolean; overwriteVariables: boolean; keepDependencies: boolean };
export function copyStepTo(workspace: Workspace, sourceProjectId: string, sourceStepId: string, options: CopyStepOptions): WorkStep {
  const source = workspace.projects.find(project => project.project_id === sourceProjectId);
  const step = source?.flows.flatMap(flow => flow.steps).find(step => step.step_id === sourceStepId);
  const project = workspace.projects.find(project => project.project_id === options.projectId);
  const flow = project?.flows.find(flow => flow.flow_id === options.flowId);
  if (!step || !source || !project || !flow) throw new Error('来源步骤或目标流程已不存在. ');
  if(source!==project&&stepReferences(step,source).some(ref=>!project.flows.some(f=>f.steps.some(s=>s.step_id===ref.stepId))))throw new Error('此步骤引用了来源项目的步骤导出, 请先导入来源流程, 或调整引用后再复制. ');
  const copy = structuredClone(step); copy.step_id = id(); copy.step_config.body.config.config_id = id();
  const base = copy.name; let n = 2;
  while (flow.steps.some(item => item.name === copy.name)) copy.name = `${base} 副本 ${n++}`;
  copy.depends_on = source === project && options.keepDependencies ? copy.depends_on : [];
  copy.targets = structuredClone(options.targets ?? (options.bindingId ? { mode: 'selected', bindingIds: [options.bindingId] } : source === project ? copy.targets ?? { mode: 'inherit' } : { mode: 'inherit' }));
  const body = copy.step_config.body;
  if ('binding_id' in body.config) {
    const bindingId = options.bindingId ?? (copy.targets.mode === 'selected' ? copy.targets.bindingIds[0] : '');
    if (bindingId && !project.ssh_bindings.some(binding => binding.binding_id === bindingId)) throw new Error('选择的目标服务器不存在. ');
    body.config.binding_id = bindingId;
  }
  if (source !== project) {
    if (options.copyVariables) Object.entries(source.variables).forEach(([key, value]) => { if (!(key in project.variables) || options.overwriteVariables) project.variables[key] = value; });
    const mapped = new Map<string, string>(); project.environment_sets ??= [];
    const command = body.type === 'LocalCommand' || body.type === 'RemoteCommand' ? body.config : null;
    const used = command ? (source.environment_sets ?? []).filter(set => (set.scope === 'both' || set.scope === (body.type === 'LocalCommand' ? 'local' : 'remote')) && (command.environment_set_ids ? command.environment_set_ids.includes(set.id) : set.autoLoad)) : [];
    used.forEach(set => { const existing = project.environment_sets!.find(item => item.name === set.name && item.scope === set.scope && JSON.stringify(item.values) === JSON.stringify(set.values));
      if (existing) mapped.set(set.id, existing.id); else { const cloned = structuredClone(set); cloned.id = id(); cloned.autoLoad = false; let n = 2; while (project.environment_sets!.some(item => item.name === cloned.name)) cloned.name = `${set.name} ${n++}`; project.environment_sets!.push(cloned); mapped.set(set.id, cloned.id); }
    });
    if ('command' in body.config) { body.config.environment_set_ids = used.map(set => mapped.get(set.id)!); delete body.config.execution_env; }
  }
  flow.steps.push(copy); return copy;
}
