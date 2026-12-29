import { OPTION_BY_ALIAS, OPTIONS, type OptionDefinition } from './options.ts';
import { hasPendingValue, newPyInstallerConfig, setOption, validatePyInstaller, pyInstallerArgv, isSpec, type BuildPlatform, type CommandShell, type ImportIssue, type ParsedPyInstaller, type PyInstallerConfig } from './model.ts';
import { detectShell, expandToken, expandVariables, quoteArgument, resolvePath, tokenizeShell, type ShellToken } from './shell.ts';
export type ParseContext = { shell?: CommandShell | 'auto'; platform?: BuildPlatform; cwd?: string; variables?: Record<string, string>; filename?: string };
function basename(path: string) { return path.replace(/\\/g, '/').split('/').pop() ?? path; }
function resolveOption(alias: string): OptionDefinition | undefined {
  if (Object.prototype.hasOwnProperty.call(OPTION_BY_ALIAS, alias)) return OPTION_BY_ALIAS[alias];
  if (alias.startsWith('--')) { const matches = [...new Set(Object.keys(OPTION_BY_ALIAS).filter(name => name.startsWith(alias)).map(name => OPTION_BY_ALIAS[name]))];
    if (matches.length === 1) return matches[0]; if (matches.length > 1) throw new Error(`PyInstaller 参数 ${alias} 不明确. `);
  }
  return undefined;
}
export function parsePyInstallerArgv(argv: string[], base = newPyInstallerConfig(), pendingVariables: string[] = []): PyInstallerConfig {
  const config = structuredClone(base); config.inputs = []; config.options = {}; config.specArgs = [];
  if (pendingVariables.length) config.pendingVariables = pendingVariables; else delete config.pendingVariables;
  let index = 0;
  function apply(option: OptionDefinition, attached?: string) {
    if (option.kind === 'flag') { if (attached !== undefined) throw new Error(`--${option.key} 不接受参数值. `); setOption(config, option.key, true); return; }
    let value = attached;
    if (value === undefined) { value = argv[++index]; if (value === undefined || (value.startsWith('-') && !/^-\d+(?:\.\d+)?$/.test(value))) throw new Error(`--${option.key} 缺少参数值. `); }
    if (option.choices && !option.choices.includes(value) && !hasPendingValue(value, pendingVariables)) throw new Error(`--${option.key} 的值应为 ${option.choices.join(' / ')}. `);
    if (['list', 'mapping', 'repeat-choice'].includes(option.kind)) { const previous = config.options[option.key]; setOption(config, option.key, [...(Array.isArray(previous) ? previous : []), value]); }
    else setOption(config, option.key, value);
  }
  for (; index < argv.length; index++) {
    const token = argv[index]; if (token === '--') { config.specArgs = argv.slice(index + 1); break; }
    if (!token.startsWith('-') || token === '-') { config.inputs.push(token); continue; }
    const equals = token.indexOf('='); const name = equals > 0 ? token.slice(0, equals) : token; const attached = equals > 0 ? token.slice(equals + 1) : undefined;
    const option = resolveOption(name); if (option) { apply(option, attached); continue; }
    if (!token.startsWith('--') && token.length > 2) { for (let char = 1; char < token.length; char++) { const short = resolveOption('-' + token[char]); if (!short) throw new Error(`PyInstaller 不支持参数 -${token[char]}. `);
      if (short.kind === 'flag') apply(short); else { apply(short, char + 1 < token.length ? token.slice(char + 1) : undefined); break; }
    } } else throw new Error(`PyInstaller 不支持参数 ${name}. `);
  }
  validatePyInstaller(config, true); return config;
}
function commandStart(tokens: string[]) {
  let offset = 0; while (['&', 'call', 'exec', 'command'].includes(tokens[offset]?.toLowerCase())) offset++;
  const executable = tokens[offset]?.replace(/^@/, ''); if (!executable) return null;
  const name = basename(executable);
  if (/^pyinstaller(?:\.exe)?$/i.test(name)) return { executable, kind: 'executable' as const, args: [] as string[], start: offset + 1 };
  if (!/^(?:python(?:w|\d+(?:\.\d+)*)?|pypy\d*|py)(?:\.exe)?$/i.test(name)) return null;
  let module = offset + 1;
  while (module < tokens.length && !tokens[module].startsWith('-m')) {
    const argument = tokens[module]; if (['-W', '-X', '--check-hash-based-pycs'].includes(argument)) { module += 2; continue; }
    if (/^-(?:[bBdEiIOPqRsSuvx]+|[23](?:\.\d+)?)$/.test(argument) || /^-[WX].+/.test(argument)) { module++; continue; }
    return null;
  }
  const value = tokens[module] === '-m' ? tokens[module + 1] : tokens[module]?.slice(2);
  if (!/^PyInstaller(?:\.__main__)?$/i.test(value ?? '')) return null;
  return { executable, kind: 'python' as const, args: tokens.slice(offset + 1, module), start: module + (tokens[module] === '-m' ? 2 : 1) };
}
function withoutRedirects(tokens: ShellToken[], issues: ImportIssue[]) {
  const result: ShellToken[] = [];
  for (let i = 0; i < tokens.length; i++) { const token = tokens[i]; if (!token.redirect) result.push(token);
    else { if (!token.value.includes('&') && tokens[i + 1]) i++; issues.push({ code: 'redirection', message: 'Shell 输入输出重定向未加入 PyInstaller 配置. ', value: token.value }); }
  } return result;
}
export function parsePyInstallerCommands(source: string, context: ParseContext = {}): ParsedPyInstaller[] {
  const shell = !context.shell || context.shell === 'auto' ? detectShell(source, context.platform === 'windows' ? 'powershell' : 'sh') : context.shell;
  const platform = context.platform ?? (shell === 'cmd' || /[a-zA-Z]:[\\/]/.test(source) ? 'windows' : 'linux');
  const values: Record<string, string> = Object.assign(Object.create(null), context.variables ?? {}); let cwd = context.cwd ?? ''; const stack: string[] = []; const issues: ImportIssue[] = [];
  if (context.filename) { const normalized = resolvePath('', context.filename); const directory = normalized.includes('/') ? normalized.replace(/\/[^/]*$/, '') : ''; if (!cwd) cwd = directory; if (directory) { values.PSScriptRoot = directory; values['~dp0'] = directory + '/'; } }
  const results: ParsedPyInstaller[] = [];
  const batch = shell === 'cmd' && (/\.(?:cmd|bat)$/i.test(context.filename ?? '') || /^\s*@?echo\s+off\b/im.test(source));
  for (const statement of tokenizeShell(source.replace(/^\uFEFF/, ''), shell, batch)) {
    const raw = statement.raw.replace(/^@/, '').trim(); if (/^(?:rem\b|::|echo\s+off\b|setlocal\b|endlocal\b)/i.test(raw)) continue;
    if (cwd) { values.CD = cwd; values.PWD = cwd; }
    const unresolved = new Set<string>(); const currentIssues = [...issues]; let tokens = withoutRedirects(statement.tokens, currentIssues);
    // Assignment syntax is parsed as data, never passed to a shell.
    const psAssignment = shell === 'powershell' ? /^\$([a-zA-Z_][\w.:]*)\s*=\s*([^]*)$/.exec(raw) : null;
    if (psAssignment) {
      const rhs = psAssignment[2].trim(); const rhsStatements = tokenizeShell(rhs, shell); const valid = rhsStatements.length === 1 && rhsStatements[0].tokens.length === 1 && (/^(['"])[^]*\1$/.test(rhs) || /^\$[\w:{}.-]+$/.test(rhs) || /^-?\d+(?:\.\d+)?$/.test(rhs));
      if (valid && !/\$\(|@\(/.test(rhs)) { const parts = tokenizeShell(rhs, shell)[0]?.tokens ?? []; values[psAssignment[1]] = parts.flatMap(token => expandToken(token, values, shell, unresolved, issues)).join(' '); }
      else issues.push({ code: 'expression', message: '未求值 PowerShell 表达式, 需要手动提供变量值. ', value: psAssignment[1] }); continue;
    }
    const first = tokens[0]?.value.replace(/^@/, '').toLowerCase();
    if (shell === 'cmd' && first === 'set') {
      const body = tokens.slice(1).map(token => token.value).join(' '); const assignment = /^([^=\s]+)=([^]*)$/.exec(body);
      if (assignment) values[assignment[1]] = expandVariables(assignment[2], values, shell).text;
      else issues.push({ code: 'set-expression', message: '未求值动态 set 表达式. ' }); continue;
    }
    let wordValues = values;
    if (shell === 'sh') {
      const assigned = Object.assign(Object.create(null), values); let hadAssignment = false;
      if (tokens[0]?.value === 'export') tokens = tokens.slice(1);
      while (tokens[0] && /^[a-zA-Z_]\w*=/.test(tokens[0].value)) { const token = tokens.shift()!; const name = token.value.slice(0, token.value.indexOf('=')); const value = expandToken(token, assigned, shell, unresolved, issues).join(' '); assigned[name] = value.slice(value.indexOf('=') + 1); hadAssignment = true; }
      if (!tokens.length) { Object.assign(values, assigned); continue; }
      if (hadAssignment) currentIssues.push({ code: 'inline-environment', message: '命令前的临时环境赋值不替换同一行参数, 也未加入导出命令; 需要时请单独配置构建环境. ' });
      wordValues = values;
    }
    const words = tokens.flatMap(token => expandToken(token, wordValues, shell, unresolved, currentIssues)); if (!words.length) continue;
    if (['cd', 'chdir', 'set-location', 'pushd', 'popd', 'cd..'].includes(words[0].toLowerCase())) {
      const command = words[0].toLowerCase(); if (command === 'popd') { cwd = stack.pop() ?? cwd; continue; }
      const parts = words.slice(1).filter(word => !['/d', '-literalpath', '-path', '--'].includes(word.toLowerCase()));
      const directory = command === 'cd..' ? '..' : parts.join(' '); if (directory) { if (command === 'pushd') stack.push(cwd); cwd = resolvePath(cwd, directory); } continue;
    }
    const launcher = commandStart(words);
    if (!launcher) { issues.push({ code: 'prefix-command', message: '前置 / 其他 Shell 命令未执行, 也未加入导出命令. ', value: words[0] }); continue; }
    const base = newPyInstallerConfig(platform); base.shell = shell; base.cwd = cwd; base.launcher = { kind: launcher.kind, executable: launcher.executable, args: launcher.args }; base.python = launcher.kind === 'python' ? launcher.executable : '';
    const config = parsePyInstallerArgv(words.slice(launcher.start), base, [...unresolved]);
    if (unresolved.size) currentIssues.push({ code: 'variables', message: '部分变量尚未解析. ', value: [...unresolved].join(', ') });
    if (config.inputs.length > 1 && isSpec(config)) currentIssues.push({ code: 'spec-inputs', message: 'SPEC 构建只使用第一个 SPEC, 其他输入会被 PyInstaller 忽略. ' });
    if (cwd && !/^(?:[a-zA-Z]:\/|\/)/.test(cwd)) currentIssues.push({ code: 'relative-cwd', message: '工作目录仍为相对路径, 请确认其起始目录. ', value: cwd });
    if (launcher.kind === 'executable') currentIssues.push({ code: 'python-unselected', message: '命令没有指定 Python; 构建前需选择解释器. ' });
    const quick = new Set(['onefile', 'onedir', 'console', 'windowed', 'name', 'icon', 'distpath', 'clean', 'noconfirm']);
    config.mode = Object.keys(config.options).some(key => !quick.has(key)) || isSpec(config) ? 'fine' : 'quick';
    results.push({ config, issues: currentIssues, variables: { ...values }, unresolved: [...unresolved], source: statement.raw });
  }
  if (!results.length) throw new Error('没有找到 PyInstaller 命令. 支持 pyinstaller 或 python -m PyInstaller. '); return results;
}
export function parsePyInstallerCommand(source: string, context: ParseContext = {}) { const results = parsePyInstallerCommands(source, context); if (results.length !== 1) throw new Error('包含多个 PyInstaller 命令, 请选择要导入的一条. '); return results[0]; }
export function formatPyInstallerCommand(config: PyInstallerConfig, shell: CommandShell = config.shell): string {
  const module = Boolean(config.python) || config.launcher.kind === 'python';
  const program = config.python || config.launcher.executable || (module ? 'python' : 'pyinstaller'); const args = module ? [...config.launcher.args, '-m', 'PyInstaller', ...pyInstallerArgv(config)] : pyInstallerArgv(config);
  return (shell === 'powershell' ? '& ' : '') + [program, ...args].map(value => quoteArgument(value, shell)).join(' ');
}
export function exportPyInstallerScript(config: PyInstallerConfig, shell: CommandShell = config.shell) {
  const command = formatPyInstallerCommand(config, shell); const quote = (value: string) => quoteArgument(value, shell);
  if (shell === 'cmd') return '@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n' + (config.cwd ? `cd /d ${quote(config.cwd).replace(/%/g, '%%')}\r\nif errorlevel 1 exit /b %errorlevel%\r\n` : '') + command.replace(/%/g, '%%') + '\r\nexit /b %errorlevel%\r\n';
  if (shell === 'powershell') return "\uFEFF$ErrorActionPreference = 'Stop'\n" + (config.cwd ? `Set-Location -LiteralPath ${quote(config.cwd)}\n` : '') + command + '\nexit $LASTEXITCODE\n';
  return '#!/usr/bin/env sh\nset -eu\n' + (config.cwd ? `cd -- ${quote(config.cwd)}\n` : '') + 'exec ' + command + '\n';
}
export function unresolvedConfigVariables(config: PyInstallerConfig) { const shell = config.shell; const values = [config.python, config.cwd, ...config.inputs, ...config.specArgs, ...Object.values(config.options).flatMap(v => Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])]; return [...new Set(values.flatMap(value => expandVariables(value, {}, shell).unresolved))]; }
export type PathReference = { path: string; label: string; kind: 'file' | 'directory'; output?: boolean };
export function pyInstallerPaths(config: PyInstallerConfig): PathReference[] {
  const paths: PathReference[] = config.inputs.map(path => ({ path: resolvePath(config.cwd, path), label: isSpec(config) ? 'SPEC 文件' : '入口脚本', kind: 'file' }));
  for (const option of OPTIONS) { const value = config.options[option.key]; if (value === undefined || typeof value === 'boolean') continue;
    for (let path of Array.isArray(value) ? value : [value]) {
      let kind = option.path; if (option.kind === 'mapping') { path = path.slice(0, Math.max(path.lastIndexOf(':'), path.lastIndexOf(';'))); kind = 'file'; }
      if (option.key === 'icon') { if (path === 'NONE') continue; path = path.replace(/,[-+]?\d+$/, ''); }
      if (option.key === 'resource') path = path.split(',')[0]; if (option.key === 'manifest' && path.includes('<')) continue;
      if (option.key === 'manifest') kind = 'file'; if (!kind || !path) continue;
      paths.push({ path: resolvePath(config.cwd, path), label: option.label, kind, output: ['distpath', 'workpath', 'specpath'].includes(option.key) });
    }
  }
  return paths.filter((p, index) => paths.findIndex(other => other.path === p.path && other.output === p.output) === index);
}
