import type { ExecutionPlan, InterpreterSyntax, SshBinding, StepBody } from '../types/index';
import { buildPreviewPlan } from '../api/mock/plan.ts';
import { packageSelection, type ExchangePackage } from './exchange.ts';
import { archiveFiles, type ArchiveFormat, type ExportFile } from './archive.ts';
import { previewId as id } from './id.ts';
import { quoteWindowsArgument } from './command-quoting.ts';
export type ExportFormat = 'json' | 'cmd' | 'sh';
export type ScriptFormat = Exclude<ExportFormat, 'json'>;
export type ScriptBundle = { files: ExportFile[]; entries: { name: string; path: string }[]; flowCount: number; name: string };
export type ScriptOptions = { includeLocalFiles?: boolean; sources?: Record<string, string> };
export type ExportArtifact = { filename: string; contents: Uint8Array; mime: string };
type Command = Extract<StepBody, { type: 'LocalCommand' | 'RemoteCommand' }>;
type Argument = string | { cmd: string; sh: string };
const encoder = new TextEncoder();
export function splitArguments(text: string): string[] {
  const args: string[] = []; let value = '', quote = '', started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && (text[i + 1] === quote || (!quote && /["']/.test(text[i + 1] ?? '')))) { value += text[++i]; started = true; }
    else if (quote) { if (c === quote) quote = ''; else value += c; }
    else if (c === '"' || c === "'") { quote = c; started = true; }
    else if (/\s/.test(c)) { if (started) { args.push(value); value = ''; started = false; } }
    else { value += c; started = true; }
  }
  if (quote) throw new Error('解释器或脚本参数有未闭合的引号. ');
  if (started) args.push(value); return args;
}
const shQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
function oneLine(value: string) { if (/[\r\n\0]/.test(value)) throw new Error('CMD 参数、目录和环境变量不能包含换行或 NUL; 多行内容请放在脚本中. '); return value; }
/** Windows CRT argument quoting, followed by CMD metacharacter protection. */
export function quoteCmdArgument(value: string): string {
  return quoteWindowsArgument(value, true);
}
function cmdSet(key: string, value: string) {
  let inside = true, escaped = '';
  for (const c of oneLine(value)) { if (c === '"') inside = !inside; escaped += c === '%' ? '%%' : !inside && /[&|<>^()]/.test(c) ? '^' + c : c; }
  return `set "${key}=${escaped}"`;
}
function arg(value: Argument, format: ScriptFormat) { return typeof value === 'string' ? format === 'cmd' ? quoteCmdArgument(value) : shQuote(value) : value[format]; }
function invoke(executable: string, args: Argument[], format: ScriptFormat) { return [arg(executable, format), ...args.map(a => arg(a, format))].join(' '); }
function rootFile(path: string): Argument { return { cmd: `"%_DTS_ROOT%${path.replace(/\//g, '\\')}"`, sh: `"$_DTS_ROOT/${path}"` }; }
function safeName(value: string, bytes = 60) {
  const name = value.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f%$`!^&()]/g, '_').replace(/[. ]+$/g, '') || 'script';
  let out = ''; for (const c of name) { if (encoder.encode(out + c).length > bytes) break; out += c; } return out;
}
const comment = (value: string) => value.replace(/[\x00-\x1f%&|<>^!()]/g, '_');
function interpreter(body: Command) {
  const config = body.config;
  const defaults: Record<Command['config']['kind'], { executable: string; command: string; script: string; syntax: InterpreterSyntax }> = {
    WindowsPowerShell: { executable: 'powershell.exe', command: '-NoProfile -Command', script: '-NoProfile -File', syntax: 'powershell' },
    PowerShell7: { executable: 'pwsh', command: '-NoProfile -Command', script: '-NoProfile -File', syntax: 'powershell' },
    Cmd: { executable: 'cmd.exe', command: '/d /s /c', script: '/d /s /c', syntax: 'batch' },
    Bash: { executable: 'bash', command: '-c', script: '', syntax: 'shell' }, Sh: { executable: 'sh', command: '-c', script: '', syntax: 'shell' },
    Custom: { executable: '', command: '', script: '', syntax: 'plain' },
  };
  const base = defaults[config.kind], custom = config.interpreter;
  const result = custom ? { executable: custom.executable, command: custom.command_args, script: custom.script_args, syntax: custom.syntax } : base;
  if (!result.executable.trim()) throw new Error('自定义解释器路径为空. '); return result;
}
export function scriptSourceKey(path: string, cwd: string | null) { return JSON.stringify([path, cwd]); }
function createPlan(pack: ExchangePackage) { return buildPreviewPlan(pack.workspace, packageSelection(pack)); }
export async function prepareScriptBundle(pack: ExchangePackage, format: ScriptFormat, options: { includeLocalFiles: boolean; readScript: (path: string, cwd: string | null) => Promise<string> }): Promise<ScriptBundle> {
  const plan = createPlan(pack); const requests = new Map<string, { path: string; cwd: string | null }>();
  if (options.includeLocalFiles) for (const unit of Object.values(plan.units)) {
    const body = unit.config.body; if (body.type === 'LocalCommand' && body.config.source?.type === 'script') requests.set(scriptSourceKey(body.config.source.path, body.config.cwd), { path: body.config.source.path, cwd: body.config.cwd });
  }
  const sources = Object.fromEntries(await Promise.all([...requests].map(async ([key, request]) => [key, await options.readScript(request.path, request.cwd)])));
  return bundleFromPlan(pack, plan, format, { includeLocalFiles: options.includeLocalFiles, sources });
}
export function buildScriptBundle(pack: ExchangePackage, format: ScriptFormat, options: ScriptOptions = {}): ScriptBundle { return bundleFromPlan(pack, createPlan(pack), format, options); }
function bundleFromPlan(pack: ExchangePackage, plan: ExecutionPlan, format: ScriptFormat, options: ScriptOptions): ScriptBundle {
  const resources: ExportFile[] = [], resourceCache = new Map<string, string>();
  const extension = { powershell: 'ps1', shell: 'sh', batch: 'cmd', python: 'py', javascript: 'js', plain: 'txt' };
  function resource(content: string, syntax: InterpreterSyntax, name: string) {
    const key = syntax + '\0' + content; const existing = resourceCache.get(key); if (existing) return existing;
    const path = `resources/${String(resources.length + 1).padStart(3, '0')}-${safeName(name)}.${extension[syntax]}`;
    if (syntax === 'powershell') content = '\uFEFF' + content.replace(/^\uFEFF/, '');
    if (syntax === 'batch' || syntax === 'shell') content = content.replace(/^\uFEFF/, '');
    resources.push({ path, content }); resourceCache.set(key, path); return path;
  }
  function binding(id: string) {
    const b = plan.bindings[id];
    if (!b || !/^[A-Za-z0-9._:%-]+$/.test(b.config.host) || b.config.host.startsWith('-') || !/^[A-Za-z0-9._-]+$/.test(b.config.username)) throw new Error('SSH 服务器地址或用户名格式不受支持. ');
    if (b.config.auth.type === 'PasswordEnv') throw new Error('OpenSSH 脚本请使用 SSH Agent 或私钥认证; 密码环境变量认证可通过 JSON 配置包迁移. ');
    if (!/^SHA256:[A-Za-z0-9+/]{43}=?$/.test(b.config.host_key_sha256)) throw new Error(`请先核实服务器「${b.name}」的 SHA256 指纹. `);
    return b;
  }
  function render(ids: string[], filename: string, name: string) {
    const active = ids.filter(step => !plan.steps[step].scope_skipped); const used = [...new Set(active.flatMap(step => { const body = plan.units[plan.work_to_task[step]].config.body; return 'binding_id' in body.config ? [body.config.binding_id] : []; }))];
    const keys = new Map(used.map((id, i) => [id, `host-${i + 1}.known_hosts`]));
    const sshOptions = (b: SshBinding, scp = false): Argument[] => [scp ? '-P' : '-p', String(b.config.port), '-o', 'StrictHostKeyChecking=yes', '-o', { cmd: `"UserKnownHostsFile=%_DTS_SESSION%\\${keys.get(b.binding_id)}"`, sh: `"UserKnownHostsFile=$_DTS_SESSION/${keys.get(b.binding_id)}"` }, '-o', 'GlobalKnownHostsFile=' + (format === 'cmd' ? 'NUL' : '/dev/null'), ...(b.config.auth.type === 'PrivateKeyFile' ? ['-i', b.config.auth.value] : [])];
    const ssh = (b: SshBinding, command: string) => invoke('ssh', [...sshOptions(b), '-l', b.config.username, '--', b.config.host, command], format);
    const target = (b: SshBinding, path: string) => `${b.config.username}@${b.config.host.includes(':') ? '[' + b.config.host + ']' : b.config.host}:${path}`;
    const scp = (b: SshBinding, source: Argument, destination: Argument, recursive = false) => invoke('scp', [...sshOptions(b, true), ...(recursive ? ['-r'] : []), '--', source, destination], format);
    const bodies = active.map((stepId, index) => {
      const step = plan.steps[stepId], body = plan.units[plan.work_to_task[stepId]].config.body;
      const project = plan.projects.find(p => p.project_id === step.project_id)!;
      let cwd: string | null = null; const commands: string[] = [];
      if (body.type === 'Upload' || body.type === 'Download') {
        const b = binding(body.config.binding_id); cwd = project.root_dir || null;
        commands.push(scp(b, body.type === 'Upload' ? body.config.local_path : target(b, body.config.remote_path), body.type === 'Upload' ? target(b, body.config.remote_path) : body.config.local_path, true));
      } else {
        const config = body.config, runtime = interpreter(body), source = config.source;
        if (body.type === 'LocalCommand') {
          cwd = config.cwd;
          const direct = source?.type !== 'script' && (format === 'cmd' ? config.kind === 'Cmd' && !/^\s*:[^:]/m.test(config.command) : (config.kind === 'Bash' || config.kind === 'Sh'));
          for (const [key, value] of Object.entries(config.execution_env ?? {})) commands.push(format === 'cmd' ? cmdSet(key, value) : `export ${key}=${shQuote(value)}`);
          if (direct) commands.push(config.command);
          else {
            let path: Argument;
            if (source?.type === 'script') {
              if (options.includeLocalFiles) { const content = options.sources?.[scriptSourceKey(source.path, cwd)]; if (content === undefined) throw new Error(`未读取本地脚本: ${source.path}`); path = rootFile(resource(content, runtime.syntax, step.name)); }
              else path = source.path;
            } else path = rootFile(resource(config.command, runtime.syntax, step.name));
            const args = [...splitArguments(runtime.script), path, ...(source?.type === 'script' ? splitArguments(source.arguments) : [])];
            commands.push(format === 'cmd' && config.kind === 'Cmd' ? `"%ComSpec%" /d /s /c "${arg(path, format)} ${args.slice(splitArguments(runtime.script).length + 1).map(a => arg(a, format)).join(' ')}"` : invoke(runtime.executable, args, format));
          }
        } else {
          const b = binding(body.config.binding_id);
          if (config.kind === 'Cmd' || config.kind === 'WindowsPowerShell' || /^[A-Za-z]:[\\/]/.test(runtime.executable)) throw new Error('SSH 独立脚本目前使用 POSIX 远端登录 Shell; Windows 远端命令可通过 JSON 配置包迁移. ');
          const prefix = config.cwd ? 'cd -- ' + shQuote(config.cwd) + ' && ' : '';
          const environment = Object.entries(config.execution_env ?? {}).map(([key, value]) => `${key}=${value}`);
          const remote = (args: string[]) => prefix + ['env', ...environment, runtime.executable, ...args].map(shQuote).join(' ');
          if (source?.type === 'script') commands.push(ssh(b, remote([...splitArguments(runtime.script), source.path, ...splitArguments(source.arguments)])));
          else if (format === 'sh' || !/[\r\n]/.test(config.command)) commands.push(ssh(b, remote([...splitArguments(runtime.command), config.command])));
          else {
            const file = resource(config.command, runtime.syntax, step.name), dir = `/tmp/devtoolspace-${id().toLowerCase()}-${index}`, remotePath = dir + '/step.' + extension[runtime.syntax];
            const cleanup = ssh(b, 'rm -f -- ' + shQuote(remotePath) + '; rmdir -- ' + shQuote(dir));
            commands.push(ssh(b, 'umask 077 && mkdir -- ' + shQuote(dir)), 'if errorlevel 1 exit /b 1', scp(b, rootFile(file), target(b, remotePath)), 'set "_DTS_COPY_STATUS=%errorlevel%"', 'if not "%_DTS_COPY_STATUS%"=="0" goto __DTS_CLEANUP_' + index,
              ssh(b, remote([...splitArguments(runtime.script), remotePath])), 'set "_DTS_COPY_STATUS=%errorlevel%"', ':__DTS_CLEANUP_' + index, cleanup, 'exit /b %_DTS_COPY_STATUS%');
          }
        }
      }
      return { step, cwd, commands, label: '__DTS_STEP_' + index };
    });
    const protectedNames = [...new Set(active.map(id => plan.steps[id].project_id))].flatMap(id => { const p = pack.workspace.projects.find(p => p.project_id === id)!; return pack.workspace.settings.environments.some(env => env.name === p.environment && env.protected) ? [p.environment] : []; });
    const lines: string[] = format === 'cmd' ? ['@echo off', 'setlocal DisableDelayedExpansion', 'set "_DTS_ROOT=%~dp0"', ...bodies.map(b => `if "%~1"=="${b.label}" goto ${b.label}`), 'chcp 65001 >nul', 'set "_DTS_FINAL=0"', `rem ${comment(name)}`] : ['#!/usr/bin/env bash', '_DTS_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1', `# ${name.replace(/[\r\n]/g, ' ')}`];
    if (format === 'sh') lines.push('_dts_final=0');
    for (const env of new Set(protectedNames)) lines.push(...(format === 'cmd' ? [`set /p "_DTS_CONFIRM=Confirm ${comment(env)}: "`, `if not "%_DTS_CONFIRM%"==${quoteCmdArgument(env)} exit /b 1`] : [`printf '%s' ${shQuote('Confirm ' + env + ': ')}`, 'IFS= read -r _dts_confirm || exit 1', `[ "$_dts_confirm" = ${shQuote(env)} ] || exit 1`]));
    if (used.length) {
      if (format === 'cmd') lines.push(`set "_DTS_SESSION=%TEMP%\\devtoolspace-${id()}"`, 'mkdir "%_DTS_SESSION%" || exit /b 1', 'if not defined DTS_KNOWN_HOSTS set "DTS_KNOWN_HOSTS=%USERPROFILE%\\.ssh\\known_hosts"');
      else lines.push('_DTS_SESSION=$(mktemp -d "${TMPDIR:-/tmp}/devtoolspace.XXXXXXXX") || exit 1', 'trap \'rm -rf -- "$_DTS_SESSION"\' EXIT', 'trap \'exit 130\' INT', 'trap \'exit 143\' TERM HUP', 'DTS_KNOWN_HOSTS=${DTS_KNOWN_HOSTS:-"$HOME/.ssh/known_hosts"}');
      for (const bindingId of used) {
        const b = binding(bindingId), lookup = b.config.port === 22 ? b.config.host : `[${b.config.host}]:${b.config.port}`, fingerprint = b.config.host_key_sha256.replace(/=+$/, ''), key = keys.get(bindingId)!;
        if (format === 'cmd') lines.push(
          invoke('ssh-keygen', ['-F', lookup, '-f', { cmd: '"%DTS_KNOWN_HOSTS%"', sh: '' }], format) + ` > "%_DTS_SESSION%\\${key}"`, 'if errorlevel 1 goto __DTS_SSH_ERROR',
          `ssh-keygen -lf "%_DTS_SESSION%\\${key}" -E sha256 > "%_DTS_SESSION%\\fingerprints"`, 'if errorlevel 1 goto __DTS_SSH_ERROR',
          `for /f "usebackq tokens=2" %%F in ("%_DTS_SESSION%\\fingerprints") do if not "%%F"=="${fingerprint}" goto __DTS_SSH_ERROR`);
        else lines.push(invoke('ssh-keygen', ['-F', lookup, '-f', { cmd: '', sh: '"$DTS_KNOWN_HOSTS"' }], format) + ' > "$_DTS_SESSION/candidates" || exit 1', `: > "$_DTS_SESSION/${key}"`, 'while IFS= read -r _dts_key; do', '  case "$_dts_key" in ""|"#"*) continue ;; esac', '  printf \'%s\\n\' "$_dts_key" > "$_DTS_SESSION/candidate"', '  ssh-keygen -lf "$_DTS_SESSION/candidate" -E sha256 > "$_DTS_SESSION/fingerprint" || continue', '  read -r _dts_bits _dts_fingerprint _dts_rest < "$_DTS_SESSION/fingerprint"', `  [ "$_dts_fingerprint" = ${shQuote(fingerprint)} ] && printf '%s\\n' "$_dts_key" >> "$_DTS_SESSION/${key}"`, 'done < "$_DTS_SESSION/candidates"', `[ -s "$_DTS_SESSION/${key}" ] || { printf '%s\\n' 'SSH fingerprint mismatch' >&2; exit 1; }`);
      }
    }
    for (const b of bodies) {
      const title = `${b.step.name}${b.step.server_name ? ' @ ' + b.step.server_name : ''}`;
      if (format === 'cmd') lines.push(`rem ${comment(title)}`, `"%ComSpec%" /d /s /c ""%~f0" "${b.label}""`, 'set "_DTS_STATUS=%errorlevel%"', 'if not "%_DTS_STATUS%"=="0" set "_DTS_FINAL=%_DTS_STATUS%"', ...(b.step.fail_policy === 'Stop' ? ['if not "%_DTS_STATUS%"=="0" goto __DTS_FINISH'] : []));
      else lines.push(`# ${title.replace(/[\r\n]/g, ' ')}`, '(', ...(b.cwd ? [`  cd -- ${shQuote(b.cwd)} || exit 1`] : []), ...b.commands, ')', '_dts_status=$?', 'if [ "$_dts_status" -ne 0 ]; then', '  _dts_final=$_dts_status', ...(b.step.fail_policy === 'Stop' ? ['  exit "$_dts_status"'] : []), 'fi');
    }
    if (format === 'cmd') {
      lines.push('goto __DTS_FINISH');
      if (used.length) lines.push(':__DTS_SSH_ERROR', 'echo SSH host verification failed. Check DTS_KNOWN_HOSTS and the configured fingerprint. 1>&2', 'set "_DTS_FINAL=1"');
      lines.push(':__DTS_FINISH', ...(used.length ? ['del /q "%_DTS_SESSION%\\*.known_hosts" "%_DTS_SESSION%\\fingerprints" "%_DTS_SESSION%\\mismatch" 2>nul', 'rmdir "%_DTS_SESSION%" 2>nul'] : []), 'exit /b %_DTS_FINAL%');
      for (const b of bodies) lines.push('', ':' + b.label, ...(b.cwd ? [`cd /d ${quoteCmdArgument(b.cwd)} || exit /b 1`] : []), ...b.commands, 'exit /b %errorlevel%');
    } else lines.push('exit "$_dts_final"');
    return { path: filename, content: format === 'cmd' ? lines.join('\n').replace(/\r?\n/g, '\r\n') + '\r\n' : lines.join('\n') + '\n', executable: format === 'sh' };
  }
  const flowIds = [...new Set(plan.order.map(step => plan.steps[step].flow_id))];
  const files: ExportFile[] = [], entries: ScriptBundle['entries'] = [];
  flowIds.forEach((flow, index) => {
    const own = plan.order.filter(step => plan.steps[step].flow_id === flow); const first = plan.steps[own[0]];
    // Each individual flow remains independently usable, including selected prerequisites.
    const closure = new Set(own); const visit = (step: string) => { for (const dep of plan.dependencies[step]) if (!closure.has(dep)) { closure.add(dep); visit(dep); } }; own.forEach(visit);
    const path = `${String(index + 1).padStart(3, '0')}-${safeName(first.project_name, 28)}-${safeName(first.flow_name, 45)}.${format}`;
    files.push(render(plan.order.filter(step => closure.has(step)), path, `${first.project_name} / ${first.flow_name}`)); entries.push({ name: `${first.project_name} / ${first.flow_name}`, path });
  });
  if (flowIds.length > 1) files.unshift(render(plan.order, `run-all.${format}`, 'All selected flows'));
  files.push(...resources);
  return { files, entries, flowCount: flowIds.length, name: safeName(pack.workspace.projects[0]?.name ?? 'export') };
}
export function scriptArtifact(bundle: ScriptBundle, archive: ArchiveFormat): ExportArtifact {
  if (bundle.files.length === 1) { const file = bundle.files[0]; return { filename: file.path, contents: encoder.encode(file.content), mime: 'text/plain;charset=utf-8' }; }
  const readme: ExportFile = { path: 'README.txt', content: ['DevToolSpace 脚本导出', '', '所有步骤按顺序执行. 并行组在导出时展开; 无需 DevToolSpace 或 Node.js 调度器. ',
    bundle.flowCount > 1 ? 'run-all 一次执行全部流程; 其他入口可单独运行一个流程及其前置步骤. 不要重复运行两种入口. ' : '运行入口脚本; resources 中的配套脚本需与入口保持相对位置. ',
    'CMD 双击或使用 cmd 执行; SH 使用 bash 执行. 需要各步骤原有的解释器. ', '上传下载使用 scp, 远端命令使用 ssh, 主机校验使用 ssh-keygen. ',
    '主机公钥必须已在本机 known_hosts 中核实, 可用 DTS_KNOWN_HOSTS 指定专用文件. CMD 对应主机的全部已记录公钥须符合配置指纹. ',
    '项目变量已展开, 环境变量在对应命令前载入; 工作目录和外部资源仍按配置指定. ', '保留失败停止/继续; 应用内的并发、重试、超时和跨流程共享调度不写入脚本. ', '', ...bundle.entries.map(entry => entry.path + '  ' + entry.name), ''].join('\n') };
  return { filename: bundle.name + '-scripts.' + archive, contents: archiveFiles([...bundle.files, readme], archive), mime: archive === 'zip' ? 'application/zip' : 'application/x-tar' };
}
export function scriptSource(pack: ExchangePackage, format: ScriptFormat): string {
  const bundle = buildScriptBundle(pack, format); if (bundle.files.length !== 1) throw new Error('包含多个流程或配套脚本, 请使用 ZIP / TAR 导出. '); return bundle.files[0].content;
}
export function packageText(pack: ExchangePackage, format: ExportFormat) { return format === 'json' ? JSON.stringify(pack, null, 2) : scriptSource(pack, format); }
