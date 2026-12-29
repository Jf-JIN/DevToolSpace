import { stepReferences, exportFields } from '../../utils/step-exports.ts';
import { builtinSnapshot } from '../../utils/builtin-variables.ts';
import type { ExecutionPlan, RunSelection, StepBody, WorkProject, Workspace } from '../../types/index';
import { previewId as id } from '../../utils/id.ts';
import { commandText } from '../../utils/command.ts';
import { commandEnvironment, validEnvironmentSet } from '../../utils/ui-model.ts';
import { validInterpreterConfig } from '../../utils/interpreters.ts';
import { visibleGroups } from '../../utils/group-editor.ts';
import { flowGates, selectedTargets } from '../../utils/execution-groups.ts';

/** UI-only plan expansion, used to render editing/validation/preview states. No command execution. */
export function validateWorkspace(workspace: Workspace): void {
  if (workspace.schema_version !== 1) throw new Error(`不支持配置版本 ${workspace.schema_version}, 当前界面支持版本 1. `);
  if (!Array.isArray(workspace.projects) || !workspace.settings || !Array.isArray(workspace.settings.environments)) throw new Error('配置缺少 projects 或 settings.environments 字段. ');
  if (!Number.isInteger(workspace.settings.max_concurrent) || workspace.settings.max_concurrent < 1 || workspace.settings.max_concurrent > 32) throw new Error('最大并发任务数应在 1–32 之间. ');
  const names = new Set<string>(); const identities = new Set<string>();
  const envs = new Set(workspace.settings.environments.map(env => env.name));
  if (!envs.size || envs.size !== workspace.settings.environments.length || [...envs].some(name => typeof name !== 'string' || !name.trim())) throw new Error('环境名称不能为空或重复, 且至少保留一个环境. ');
  const checkId = (value: string) => { if (typeof value !== 'string' || !value || identities.has(value)) throw new Error('配置中存在空白或重复的对象 ID. '); identities.add(value); };
  const checkName = (value: string, kind: string) => { if (typeof value !== 'string' || !value.trim() || value.length > 64) throw new Error(`${kind}名称应为 1–64 个字符. `); };
  for (const project of workspace.projects) {
    checkName(project.name, '项目'); checkId(project.project_id);
    if (typeof project.root_dir !== 'string' || typeof project.description !== 'string') throw new Error(`项目「${project.name}」的说明与根目录应为文本. `);
    if (names.has(project.name.trim())) throw new Error(`项目名称重复: ${project.name}`); names.add(project.name.trim());
    if (!envs.has(project.environment)) throw new Error(`项目「${project.name}」的环境不存在. `);
    if (!Array.isArray(project.flows) || !Array.isArray(project.ssh_bindings) || !project.variables || typeof project.variables !== 'object') throw new Error(`项目「${project.name}」缺少流程、变量或服务器绑定. `);
    if (Object.entries(project.variables).some(([key, value]) => ['project.','sys.','steps.'].some(prefix=>key.startsWith(prefix)) || typeof value !== 'string')) throw new Error('变量值应为文本, project.* 是内置变量名称. ');
    const sets = project.environment_sets ?? [];
    if (!Array.isArray(sets) || sets.some(set => !validEnvironmentSet(set)) || new Set(sets.map(set => set.id)).size !== sets.length || new Set(sets.map(set => set.name)).size !== sets.length) throw new Error('环境变量组名称、ID 或变量格式无效. ');
    const flowNames = new Set<string>(); const bindingNames = new Set<string>();
    for (const binding of project.ssh_bindings) {
      checkName(binding.name, '服务器'); checkId(binding.binding_id);
      if (bindingNames.has(binding.name.trim())) throw new Error(`服务器名称重复: ${binding.name}`); bindingNames.add(binding.name.trim());
      if (!envs.has(binding.env_name) || !binding.config || !binding.config.auth) throw new Error(`服务器「${binding.name}」的配置不完整. `);
    }
    for (const flow of project.flows) {
      checkName(flow.name, '流程'); checkId(flow.flow_id);
      if (flowNames.has(flow.name.trim())) throw new Error(`流程名称重复: ${flow.name}`); flowNames.add(flow.name.trim());
      if (!Array.isArray(flow.steps) || !Array.isArray(flow.depends_on)) throw new Error(`流程「${flow.name}」格式不正确. `);
      const checkTargets = (targets: typeof flow.targets) => {
        if (targets && (targets.mode !== 'inherit' && targets.mode !== 'selected')) throw new Error('服务器选择模式无效. ');
        if (targets?.mode === 'selected' && (!Array.isArray(targets.bindingIds) || !targets.bindingIds.length || new Set(targets.bindingIds).size !== targets.bindingIds.length || targets.bindingIds.some(id => !project.ssh_bindings.some(b => b.binding_id === id)))) throw new Error('指定服务器至少选择一台, 且必须来自项目目标服务器. ');
      };
      checkTargets(flow.targets);
      if (flow.groups !== undefined) {
        if (!Array.isArray(flow.groups)) throw new Error('执行组格式无效. ');
        const members = new Set<string>(); const groups = new Set<string>();
        for (const group of flow.groups) {
          checkName(group.name, '执行组');
          if (!group.id || groups.has(group.id) || !['sequence', 'parallel-all', 'parallel-any'].includes(group.mode) || !Array.isArray(group.step_ids) || !group.step_ids.length) throw new Error('执行组名称、模式或成员无效. ');
          groups.add(group.id);
          for (const member of group.step_ids) { if (members.has(member) || !flow.steps.some(s => s.step_id === member)) throw new Error('每个步骤只能属于一个有效执行组. '); members.add(member); }
        }
      }
      for (const step of flow.steps) {
        checkName(step.name, '步骤'); checkId(step.step_id);
        if (!Array.isArray(step.depends_on) || !step.step_config?.body?.config || !step.step_config.policy || !['LocalCommand', 'RemoteCommand', 'Upload', 'Download'].includes(step.step_config.body.type)) throw new Error(`步骤「${step.name}」配置不完整. `);
        const body = step.step_config.body;
        if (body.type === 'LocalCommand' || body.type === 'RemoteCommand') {
          if (!['WindowsPowerShell', 'PowerShell7', 'Cmd', 'Bash', 'Sh', 'Custom'].includes(body.config.kind) || (body.config.interpreter !== undefined && !validInterpreterConfig(body.config.interpreter))) throw new Error(`步骤「${step.name}」的解释器配置无效. `);
          if (typeof body.config.command !== 'string' || (body.config.cwd !== null && typeof body.config.cwd !== 'string') || typeof body.config.interactive !== 'boolean') throw new Error(`步骤「${step.name}」的命令、目录或交互配置不完整. `);
          const source = body.config.source;
          if (body.config.environment_set_ids !== undefined && (!Array.isArray(body.config.environment_set_ids) || body.config.environment_set_ids.some(id => !sets.some(set => set.id === id)))) throw new Error(`步骤「${step.name}」的环境变量组不存在. `);
          if (source && (!['text', 'script'].includes(source.type) || (source.type === 'script' && (typeof source.path !== 'string' || typeof source.arguments !== 'string')))) throw new Error(`步骤「${step.name}」的脚本文件与参数应为文本. `);
        } else if (typeof body.config.local_path !== 'string' || typeof body.config.remote_path !== 'string') throw new Error(`步骤「${step.name}」的传输路径应为文本. `);
        const outputNames=new Set<string>();
        if(step.exports&&(!Array.isArray(step.exports)||step.exports.length>64))throw new Error('每步最多声明 64 个导出变量. ');
        for(const row of step.exports??[]){
          if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(row.name)||outputNames.has(row.name)||!['config','stdout'].includes(row.source))throw new Error('步骤导出名称或来源无效. ');
          outputNames.add(row.name);
          if(row.source==='config'&&!exportFields(body).includes(row.field))throw new Error('步骤导出字段无效. ');
          if(typeof row.pattern!=='string'||row.pattern.length>65536)throw new Error('步骤导出正则应为不超过 64 KiB 的文本. '); // Rust regex is authoritative; JavaScript syntax differs.
          if(!Number.isInteger(row.group)||row.group<0)throw new Error('步骤导出捕获组无效. ');
        }
        checkTargets(step.targets);
        if (step.targets?.mode === 'selected' && step.targets.bindingIds.some(id => !selectedTargets(flow.targets, project.ssh_bindings.map(b => b.binding_id)).includes(id))) throw new Error(`步骤「${step.name}」指定了流程范围之外的服务器. `);
      }
    }
  }
  const steps = new Set(workspace.projects.flatMap(project => project.flows.flatMap(flow => flow.steps.map(step => step.step_id))));
  const flows = new Set(workspace.projects.flatMap(project => project.flows.map(flow => flow.flow_id)));
  for (const project of workspace.projects) for (const flow of project.flows) {
    if (flow.depends_on.some(dep => !flows.has(dep))) throw new Error(`流程「${flow.name}」的前置流程不存在. `);
    if (flow.steps.some(step => step.depends_on.some(dep => !steps.has(dep)))) throw new Error(`流程「${flow.name}」中存在无效的前置步骤. `);
  }
}
function resolveText(text: string, variables: Record<string, string>, stack: string[] = []): string {
  if (stack.length > 16) throw new Error('变量嵌套超过 16 层. ');
  return text.replace(/\$\$\{([^}]+)\}|\$\{([^}]+)\}/g, (_match, escaped: string | undefined, name: string) => {
    if (escaped) return (escaped.startsWith('steps.')?'$${':'${') + escaped + '}';
    if (stack.includes(name)) throw new Error(`变量循环引用: ${[...stack, name].join(' → ')}`);
    if(name.startsWith('steps.'))return '${'+name+'}';
    if (!(name in variables)) throw new Error('未定义变量: ' + name + '. Shell 自身的变量请用 $${…} 转义. ');
    return resolveText(variables[name], variables, [...stack, name]);
  });
}
function resolveBody(body: StepBody, project: WorkProject, builtins: Record<string,string>): StepBody {
  const result = structuredClone(body); const values = { ...project.variables, ...builtins, 'project.root': project.root_dir, 'project.name': project.name };
  if (result.type === 'LocalCommand' || result.type === 'RemoteCommand') {
    if (result.config.kind === 'Custom' && !result.config.interpreter) throw new Error('请填写自定义解释器. ');
    if (result.config.interpreter) {
      const interpreter = result.config.interpreter;
      interpreter.executable = resolveText(interpreter.executable, values);
      interpreter.command_args = resolveText(interpreter.command_args, values); interpreter.script_args = resolveText(interpreter.script_args, values);
      if (!interpreter.executable.trim()) throw new Error('请填写解释器可执行文件路径. ');
    }
    result.config.execution_env = commandEnvironment(project, result.type === 'LocalCommand', result.config.environment_set_ids);
    if (result.config.source?.type === 'script') {
      if (!result.config.source.path.trim()) throw new Error('请选择或填写脚本文件路径. ');
      result.config.source.path = resolveText(result.config.source.path, values);
      result.config.source.arguments = resolveText(result.config.source.arguments, values);
      result.config.command = commandText(result);
    }
    if (!result.config.command.trim()) throw new Error('命令不能为空. ');
    if (result.config.source?.type !== 'script') result.config.command = resolveText(result.config.command, values);
    result.config.cwd = result.config.cwd ? resolveText(result.config.cwd, values) : result.type === 'LocalCommand' ? project.root_dir || null : null;
  } else {
    result.config.local_path = resolveText(result.config.local_path, values); result.config.remote_path = resolveText(result.config.remote_path, values);
    if (!result.config.local_path.trim() || !result.config.remote_path.startsWith('/')) throw new Error('请填写本地路径, 以及以 / 开头的远端路径. ');
  }
  return result;
}
export function buildPreviewPlan(workspace: Workspace, selection: string[] | RunSelection): ExecutionPlan {
  validateWorkspace(workspace);
  workspace=structuredClone(workspace);
  for(const project of workspace.projects)for(const flow of project.flows)for(const step of flow.steps)for(const ref of stepReferences(step,project)){
    const source=project.flows.flatMap(f=>f.steps).find(s=>s.step_id===ref.stepId);
    if(source===step||!source?.exports?.some(e=>e.name===ref.name))throw new Error(`无效的步骤导出引用: ${ref.name}`);
    if(!step.depends_on.includes(ref.stepId))step.depends_on.push(ref.stepId);
  }
  const builtins=builtinSnapshot();
  const projects = selectProjects(workspace, Array.isArray(selection) ? { kind: 'projects', projectIds: selection } : selection);
  const plan: ExecutionPlan = { units: {}, work_to_task: {}, dependencies: {}, steps: {}, bindings: {}, order: [], projects, gates: {} };
  const activeFlows = new Map(projects.flatMap(project => project.flows.filter(flow => flow.enable).map(flow => [flow.flow_id, flow] as const)));
  const sharing = new Map<string, string>();
  const owners = new Map<string, { id: string; target?: string }[]>();
  const pending: { id: string; flow: typeof projects[number]['flows'][number]; step: typeof projects[number]['flows'][number]['steps'][number]; target?: string }[] = [];
  for (const project of projects) {
    project.ssh_bindings.forEach(binding => { plan.bindings[binding.binding_id] = binding; });
    for (const flow of project.flows.filter(flow => flow.enable)) {
      const displayGroups = visibleGroups(flow);
      const targets = selectedTargets(flow.targets, project.ssh_bindings.map(b => b.binding_id));
      const contexts: (string | undefined)[] = targets.length ? targets : [undefined];
      for (const [index, target] of contexts.entries()) for (const step of flow.steps.filter(step => step.enabled)) {
        const instance = index === 0 ? step.step_id : `${step.step_id}@${target}`;
        const binding = project.ssh_bindings.find(b => b.binding_id === target);
        const excluded = step.targets?.mode === 'selected' && !step.targets.bindingIds.includes(target ?? '');
        let body: StepBody;
        try { body = resolveBody(step.step_config.body, project, builtins); } catch (error) { throw new Error(`步骤「${step.name}」: ${error instanceof Error ? error.message : String(error)}`); }
        const policy = step.step_config.policy;
        if (!Number.isInteger(policy.timeout) || policy.timeout < 0 || policy.timeout > 86400 || !Number.isInteger(policy.max_retries) || policy.max_retries < 0 || policy.max_retries > 10 || !Number.isInteger(policy.retry_delay) || policy.retry_delay < 0 || policy.retry_delay > 3600) throw new Error(`步骤「${step.name}」的超时或重试参数不正确. `);
        if ('interactive' in body.config && body.config.interactive && policy.reuse === 'ShareWithinRun') throw new Error(`交互步骤「${step.name}」应选择独立执行. `);
        if ('binding_id' in body.config) {
          if (!binding?.config.host.trim()) throw new Error(`步骤「${step.name}」没有有效的目标服务器, 请先选择项目或流程目标. `);
          if (binding.env_name !== project.environment) throw new Error(`步骤「${step.name}」的服务器环境与项目环境不一致. `);
          body.config.binding_id = binding.binding_id;
        }
        plan.steps[instance] = { step_id: instance, source_step_id: step.step_id, project_id: project.project_id, project_name: project.name, flow_id: flow.flow_id, flow_name: flow.name, name: step.name, fail_policy: policy.fail_policy,
          binding_id: target, server_name: binding?.name, scope_skipped: excluded, group_name: displayGroups.find(g => g.step_ids.includes(step.step_id))?.name, group_mode: displayGroups.find(g => g.step_ids.includes(step.step_id))?.mode };
        plan.order.push(instance); pending.push({ id: instance, flow, step, target });
        const instances = owners.get(step.step_id) ?? []; instances.push({ id: instance, target }); owners.set(step.step_id, instances);
        const { config_id: _configId, ...effective } = body.config; void _configId;
        const taskPolicy = { timeout: policy.timeout, max_retries: policy.max_retries, retry_delay: policy.retry_delay };
        const key = JSON.stringify([body.type, effective, taskPolicy]);
        const taskId = !excluded && !step.exports?.length && !stepReferences(step,project).length && policy.reuse === 'ShareWithinRun' ? sharing.get(key) ?? id() : id();
        if (!excluded && !step.exports?.length && !stepReferences(step,project).length && policy.reuse === 'ShareWithinRun') sharing.set(key, taskId);
        plan.work_to_task[instance] = taskId;
        plan.units[taskId] ??= { unit_id: taskId, config: { body, policy: taskPolicy }, source_steps: [], unit_state: 'Pending', result: null };
        plan.units[taskId].source_steps.push(instance);
      }
    }
  }
  for (const item of pending) {
    if(!plan.steps[item.id].scope_skipped){const project=projects.find(p=>p.project_id===plan.steps[item.id].project_id)!;for(const ref of stepReferences(item.step,project))if(!owners.get(ref.stepId)?.some(source=>source.target===item.target&&!plan.steps[source.id].scope_skipped))throw new Error(`步骤「${item.step.name}」的导出来源在当前目标中不可用, 请检查目标范围. `);}
    const expand = (source: string) => {
      const instances = owners.get(source);
      if (!instances?.length) throw new Error(`步骤「${item.step.name}」依赖已禁用或未选择的步骤. `);
      const same = instances.filter(other => other.target === item.target);
      return (same.length ? same : instances).map(other => other.id);
    };
    const gates = flowGates(item.flow)[item.step.step_id] ?? [];
    const explicit = [...item.step.depends_on];
    for (const flowId of item.flow.depends_on) {
      const predecessor = activeFlows.get(flowId);
      if (!predecessor) throw new Error(`流程「${item.flow.name}」依赖未启用或未选择的流程. `);
      const enabled = predecessor.steps.filter(s => s.enabled);
      if (!enabled.length) throw new Error(`前置流程「${predecessor.name}」没有可执行步骤. `);
      explicit.push(...enabled.map(s => s.step_id));
    }
    plan.gates![item.id] = [...gates.map(g => ({ ...g, step_ids: g.step_ids.flatMap(expand) })), ...(explicit.length ? [{ mode: 'all' as const, step_ids: [...new Set(explicit.flatMap(expand))] }] : [])];
    plan.dependencies[item.id] = [...new Set(plan.gates![item.id].flatMap(g => g.step_ids))];
  }
  if (!plan.order.length) throw new Error('没有可执行步骤, 请添加步骤并启用相应流程. ');
  const done = new Set<string>(); const order: string[] = [];
  while (order.length < plan.order.length) {
    const ready = plan.order.filter(step => !done.has(step) && plan.dependencies[step].every(dep => done.has(dep)));
    if (!ready.length) {
      const missing = plan.order.find(step => plan.dependencies[step].some(dep => !plan.steps[dep]));
      throw new Error(missing ? `步骤「${plan.steps[missing].name}」依赖已禁用或未选择的步骤. ` : '步骤或流程依赖存在循环, 请检查前置关系. ');
    }
    ready.forEach(step => { done.add(step); order.push(step); });
  }
  plan.order = order; return plan;
}

function selectProjects(workspace: Workspace, selection: RunSelection): WorkProject[] {
  if (selection.kind === 'step') {
    workspace = structuredClone(workspace);
    const flow = workspace.projects.find(p=>p.project_id===selection.projectId)?.flows.find(f=>f.flow_id===selection.flowId);
    if (flow) { flow.enable=true; const step=flow.steps.find(s=>s.step_id===selection.stepId); if(step)step.enabled=true; }
  }
  if (selection.kind === 'projects') {
    const projects = structuredClone(workspace.projects.filter(project => selection.projectIds.includes(project.project_id)));
    if (!projects.length || new Set(selection.projectIds).size !== projects.length) throw new Error('请选择有效的项目. ');
    return projects;
  }
  const project = workspace.projects.find(item => item.project_id === selection.projectId);
  if (!project) throw new Error('项目已不存在, 请重新选择. ');
  const requested = new Set<string>();
  if (selection.kind === 'step') {
    const flow = project.flows.find(item => item.flow_id === selection.flowId);
    const step = flow?.steps.find(item => item.step_id === selection.stepId);
    if (!flow || !step) throw new Error('所选步骤已不存在. ');
    if (!step.enabled) throw new Error('请先启用所选步骤. ');
    requested.add(step.step_id);
  } else {
    if (!selection.flowIds.length || selection.flowIds.some(id => !project.flows.some(flow => flow.flow_id === id))) throw new Error('请至少选择一个有效流程. ');
    for (const flow of project.flows.filter(flow => selection.flowIds.includes(flow.flow_id))) {
      if (!flow.enable) throw new Error(`请先启用流程「${flow.name}」. `);
      flow.steps.filter(step => step.enabled).forEach(step => requested.add(step.step_id));
    }
  }
  const all = new Map(workspace.projects.flatMap(project => project.flows.flatMap(flow => flow.steps.map(step => [step.step_id, { project, flow, step }] as const))));
  if (selection.includeDependencies) {
    const visit = (id: string) => {
      const item = all.get(id); if (!item || !item.step.enabled || !item.flow.enable) throw new Error('前置依赖不存在或已禁用, 请检查依赖配置. ');
      const dependencies = [...item.step.depends_on, ...(flowGates(item.flow)[item.step.step_id] ?? []).flatMap(g => g.step_ids)];
      for (const flowId of item.flow.depends_on) {
        const flow = workspace.projects.flatMap(project => project.flows).find(flow => flow.flow_id === flowId);
        if (!flow?.enable) throw new Error('前置流程不存在或已禁用. ');
        flow.steps.filter(step => step.enabled).forEach(step => dependencies.push(step.step_id));
      }
      for (const dependency of dependencies) if (!requested.has(dependency)) { requested.add(dependency); visit(dependency); }
    };
    [...requested].forEach(visit);
  }
  return structuredClone(workspace.projects).flatMap(project => {
    project.flows = project.flows.flatMap(flow => {
      flow.steps = flow.steps.filter(step => requested.has(step.step_id));
      if (!flow.steps.length) return [];
      flow.enable = true;
      flow.groups = flow.groups?.map(g => ({ ...g, step_ids: g.step_ids.filter(id => requested.has(id)) })).filter(g => g.step_ids.length);
      if (!selection.includeDependencies) { flow.depends_on = []; flow.steps.forEach(step => { step.depends_on = []; }); }
      return [flow];
    });
    return project.flows.length ? [project] : [];
  });
}
