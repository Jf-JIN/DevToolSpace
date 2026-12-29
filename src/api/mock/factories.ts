import { remapOutputReferences } from '../../utils/step-exports.ts';
import type { SshBinding, WorkFlow, WorkProject, WorkStep, Workspace } from '../../types/index';
import { previewId as id } from '../../utils/id.ts';

export function newFlow(name = '默认流程'): WorkFlow { return { flow_id: id(), name, enable: true, depends_on: [], steps: [] }; }
export function newStep(name = '新步骤'): WorkStep {
  return { step_id: id(), name, enabled: true, depends_on: [], step_config: {
    body: { type: 'LocalCommand', config: { config_id: id(), kind: 'PowerShell7', command: '', cwd: null, interactive: true } },
    policy: { timeout: 0, max_retries: 0, retry_delay: 2, reuse: 'Independent', fail_policy: 'Stop' },
  } };
}
export function fingerprintFor(host: string, port: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const text = `${host}:${port}:UI-demo-key`;
  return 'SHA256:' + Array.from({ length: 43 }, (_, index) => alphabet[(text.charCodeAt(index % text.length) + index * 7) % alphabet.length]).join('');
}
export function newBinding(name: string, environment: string, host = ''): SshBinding {
  return { binding_id: id(), name, env_name: environment, config: { config_id: id(), host, port: 22, username: 'deploy',
    auth: { type: 'Agent' }, host_key_sha256: host ? fingerprintFor(host, 22) : '' } };
}
export function newProject(template: string, name: string): WorkProject {
  const project: WorkProject = { project_id: id(), name, description: '', root_dir: '', environment: '开发环境', variables: {}, flows: [newFlow()], ssh_bindings: [] };
  if (template === 'local') {
    project.description = '检查本地环境, 运行构建命令, 并查看每一步的输出. ';
    const first = newStep('检查执行环境');
    if (first.step_config.body.type === 'LocalCommand') first.step_config.body.config.command = 'cargo --version';
    const second = newStep('构建项目'); second.depends_on = [first.step_id];
    if (second.step_config.body.type === 'LocalCommand') second.step_config.body.config.command = 'cargo build --release';
    const third = newStep('检查构建产物'); third.depends_on = [second.step_id];
    if (third.step_config.body.type === 'LocalCommand') third.step_config.body.config.command = 'Get-ChildItem ./target/release';
    project.flows[0].name = '本地构建'; project.flows[0].steps = [first, second, third];
  } else if (template === 'deploy') {
    project.description = '编排本地构建、产物上传与远端操作, 让每次部署都有迹可循. ';
    project.root_dir = './workspace/devtoolspace';
    project.variables = { app_name: 'devtoolspace', release_dir: '/opt/devtoolspace/releases', version: '2026.12.20' };
    const binding = newBinding('应用服务器 · 01', project.environment, '192.0.2.10'); project.ssh_bindings.push(binding);
    const build = newStep('构建应用');
    if (build.step_config.body.type === 'LocalCommand') { build.step_config.body.config.command = 'cargo build --release'; build.step_config.body.config.cwd = '${project.root}'; }
    const upload = newStep('上传构建产物'); upload.depends_on = [build.step_id];
    upload.step_config.policy.max_retries = 1;
    upload.step_config.body = { type: 'Upload', config: { config_id: id(), binding_id: binding.binding_id, local_path: '${project.root}/target/release', remote_path: '${release_dir}/${version}' } };
    const deploy = newStep('切换版本并重启服务'); deploy.depends_on = [upload.step_id];
    deploy.step_config.body = { type: 'RemoteCommand', config: { config_id: id(), binding_id: binding.binding_id, kind: 'Bash', cwd: '/opt/devtoolspace',
      command: './scripts/deploy.sh --version ${version}', interactive: true } };
    const download = newStep('下载部署日志'); download.depends_on = [deploy.step_id]; download.step_config.policy.fail_policy = 'Continue';
    download.step_config.body = { type: 'Download', config: { config_id: id(), binding_id: binding.binding_id, local_path: '${project.root}/logs/deploy.log', remote_path: '/opt/devtoolspace/logs/deploy.log' } };
    const check = newStep('检查服务状态'); check.depends_on = [deploy.step_id];
    check.step_config.body = { type: 'RemoteCommand', config: { config_id: id(), binding_id: binding.binding_id, kind: 'Sh', command: 'systemctl is-active devtoolspace', cwd: null, interactive: false } };
    project.flows[0].name = '构建与发布'; project.flows[0].steps = [build, upload, deploy, download, check];
  } else if (template !== 'blank') { throw new Error('模板不存在, 请重新选择. '); }
  return project;
}
export function duplicateProject(project: WorkProject, sharedIds?: Map<string, string>): WorkProject {
  const copy = structuredClone(project); const ids = sharedIds ?? new Map<string, string>();
  [copy.project_id, ...copy.flows.flatMap(flow => [flow.flow_id, ...flow.steps.map(step => step.step_id)]), ...copy.ssh_bindings.map(binding => binding.binding_id)].forEach(value => { if (!ids.has(value)) ids.set(value, id()); });
  copy.project_id = ids.get(copy.project_id)!; copy.name += ' 副本';
  copy.server_refs = Object.fromEntries(Object.entries(copy.server_refs ?? {}).map(([binding, server]) => [ids.get(binding)!, server]));
  const envIds = new Map((copy.environment_sets ?? []).map(set => [set.id, id()]));
  copy.environment_sets?.forEach(set => { set.id = envIds.get(set.id)!; });
  copy.ssh_bindings.forEach(binding => { binding.binding_id = ids.get(binding.binding_id)!; binding.config.config_id = id(); });
  copy.flows.forEach(flow => {
    if (flow.targets?.mode === 'selected') flow.targets.bindingIds = flow.targets.bindingIds.map(key => ids.get(key)!);
    flow.groups?.forEach(group => { group.id = id(); group.step_ids = group.step_ids.map(key => ids.get(key)!); });
    flow.flow_id = ids.get(flow.flow_id)!; flow.depends_on = flow.depends_on.flatMap(dep => ids.has(dep) ? [ids.get(dep)!] : []);
    flow.steps.forEach(step => { step.step_id = ids.get(step.step_id)!; step.depends_on = step.depends_on.flatMap(dep => ids.has(dep) ? [ids.get(dep)!] : []); step.step_config.body.config.config_id = id();
      if (step.targets?.mode === 'selected') step.targets.bindingIds = step.targets.bindingIds.map(key => ids.get(key)!);
      if ('command' in step.step_config.body.config) { step.step_config.body.config.environment_set_ids = step.step_config.body.config.environment_set_ids?.map(key => envIds.get(key)!); delete step.step_config.body.config.execution_env; }
      if ('binding_id' in step.step_config.body.config) step.step_config.body.config.binding_id = ids.get(step.step_config.body.config.binding_id) ?? '';
    });
  }); return remapOutputReferences(copy,ids);
}
export function initialWorkspace(): Workspace {
  const app = newProject('deploy', '双流程部署 · 共享构建'); app.description = '文档案例二: 两个流程共享一次构建, 再分别上传与发布; 运行时按流程分页. '; app.environment = '测试环境'; app.ssh_bindings.forEach(binding => { binding.env_name = app.environment; });
  app.ssh_bindings.push(newBinding('应用服务器 · 02', app.environment, '192.0.2.11'));
  app.flows[0].name = '服务 A 发布'; app.flows[0].steps[0].step_config.policy.reuse = 'ShareWithinRun'; if ('interactive' in app.flows[0].steps[0].step_config.body.config) app.flows[0].steps[0].step_config.body.config.interactive = false;
  const second = duplicateProject(app).flows[0]; second.name = '服务 B 发布';
  second.steps.forEach(step => { const body = step.step_config.body; if ('binding_id' in body.config) body.config.binding_id = app.ssh_bindings[1].binding_id; if (body.type === 'RemoteCommand' && body.config.interactive) body.config.inputPrompt = 'password'; });
  app.flows.push(second);
  const release = newFlow('生产发布'); release.enable = false; app.flows.push(release);
  const docs = newProject('deploy', '并行准备与汇合'); docs.description = '文档案例三: 本地构建与远端准备并行, 上传等待两项完成, 随后重启. '; docs.root_dir = './workspace/myservice';
  const build = docs.flows[0].steps[0];
  if (build.step_config.body.type === 'LocalCommand') build.step_config.body.config.source = { type: 'script', path: '${project.root}/scripts/build.ps1', arguments: '-Configuration Release' };
  const prepare = newStep('准备远端目录'); prepare.step_config.body = { type: 'RemoteCommand', config: { config_id: id(), binding_id: docs.ssh_bindings[0].binding_id, kind: 'Bash', command: 'mkdir -p /opt/myservice/releases', cwd: null, interactive: false } };
  const upload = docs.flows[0].steps[1]; upload.depends_on = [build.step_id, prepare.step_id];
  const restart = docs.flows[0].steps[2]; restart.name = '执行重启脚本'; restart.depends_on = [upload.step_id];
  if (restart.step_config.body.type === 'RemoteCommand') { restart.step_config.body.config.interactive = false; restart.step_config.body.config.source = { type: 'script', path: '/opt/myservice/scripts/restart.sh', arguments: '--check' }; }
  docs.flows[0].name = '并行构建与部署'; docs.flows[0].steps = [build, prepare, upload, restart];
  docs.flows[0].steps.forEach(step => { step.depends_on = []; });
  docs.flows[0].groups = [{ id: id(), name: '构建与准备', mode: 'parallel-all', step_ids: [build.step_id, prepare.step_id] }, { id: id(), name: '上传与重启', mode: 'sequence', step_ids: [upload.step_id, restart.step_id] }];
  const blank = newProject('blank', '新的部署计划'); blank.environment = '生产环境'; blank.description = '从一个空白流程开始, 按自己的方式编排. ';
  return { schema_version: 1, revision: 1, projects: [app, docs, blank], settings: { max_concurrent: 3,
    environments: [{ name: '开发环境', protected: false }, { name: '测试环境', protected: false }, { name: '生产环境', protected: true }] } };
}
