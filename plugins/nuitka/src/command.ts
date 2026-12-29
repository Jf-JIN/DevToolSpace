import { OPTION_BY_ALIAS, type OptionDefinition } from './options.ts';
import { newNuitkaConfig, setOption, validateNuitka, nuitkaArgv, type BuildPlatform, type CommandShell, type ImportIssue, type ParsedNuitka, type NuitkaConfig } from './model.ts';
import { detectShell, expandToken, expandVariables, quoteArgument, resolvePath, tokenizeShell, type ShellToken } from './shell.ts';
export type ParseContext = { shell?: CommandShell | 'auto'; platform?: BuildPlatform; cwd?: string; variables?: Record<string, string>; filename?: string };
function basename(path: string) { return path.replace(/\\/g, '/').split('/').pop() ?? path; }
function resolveOption(alias: string): OptionDefinition | undefined {
  if (Object.prototype.hasOwnProperty.call(OPTION_BY_ALIAS, alias)) return OPTION_BY_ALIAS[alias];
  if (alias.startsWith('--')) { const matches = [...new Set(Object.keys(OPTION_BY_ALIAS).filter(name => name.startsWith(alias)).map(name => OPTION_BY_ALIAS[name]))];
    if (matches.length === 1) return matches[0]; if (matches.length > 1) throw new Error(`Nuitka 参数 ${alias} 不明确. `);
  }
  return undefined;
}
export function parseNuitkaArgv(argv: string[], base = newNuitkaConfig(), pendingVariables: string[] = []): NuitkaConfig {
 const config = structuredClone(base); config.inputs=[];config.options={};config.runArgs=[];
 if(pendingVariables.length)config.pendingVariables=pendingVariables;else delete config.pendingVariables;
 for(let index=0;index<argv.length;index++){
  const token=argv[index];
  if(token==='--'){const rest=argv.slice(index+1);if(rest.length){config.inputs=[rest[0]];config.runArgs=rest.slice(1);}break;}
  if(!token.startsWith('-')||token==='-'){config.inputs=[token];config.runArgs=argv.slice(index+1);break;}
  const eq=token.indexOf('='),name=eq>0?token.slice(0,eq):token;let attached=eq>0?token.slice(eq+1):undefined;
  const modes:Record<string,string>={'--standalone':'standalone','--onefile':'onefile','--module':'module','--package':'package'};
  if(modes[name]){if(attached!==undefined)throw Error(name+' 不接受参数值. ');setOption(config,'mode',modes[name]);continue;}
  const alias=name==='-h'?'--help':name;
  const option=resolveOption(alias);if(!option)throw Error('Nuitka 不支持参数 '+name+'. ');
  if(option.kind==='flag'){if(attached!==undefined)throw Error(name+' 不接受参数值. ');setOption(config,option.key,true);continue;}
  if(attached===undefined){attached=argv[++index];if(attached===undefined||attached.startsWith('--'))throw Error(name+' 缺少参数值. ');}
  if(['list','mapping','repeat-choice'].includes(option.kind)){const old=config.options[option.key];setOption(config,option.key,[...(Array.isArray(old)?old:[]),attached]);}else setOption(config,option.key,attached);
 }
 validateNuitka(config,true);return config;
}
function commandStart(tokens: string[]) {
  let offset = 0; while (['&', 'call', 'exec', 'command'].includes(tokens[offset]?.toLowerCase())) offset++;
  const executable = tokens[offset]?.replace(/^@/, ''); if (!executable) return null;
  const name = basename(executable);
  if (/^nuitka(?:3|\d+(?:\.\d+)*)?(?:-run)?(?:\.exe)?$/i.test(name)) return { executable, kind: 'executable' as const, args: [] as string[], start: offset + 1 };
  if (!/^(?:python(?:w|\d+(?:\.\d+)*)?|pypy\d*|py)(?:\.exe)?$/i.test(name)) return null;
  let module = offset + 1;
  while (module < tokens.length && !tokens[module].startsWith('-m')) {
    const argument = tokens[module]; if (['-W', '-X', '--check-hash-based-pycs'].includes(argument)) { module += 2; continue; }
    if (/^-(?:[bBdEiIOPqRsSuvx]+|[23](?:\.\d+)?)$/.test(argument) || /^-[WX].+/.test(argument)) { module++; continue; }
    return null;
  }
  const value = tokens[module] === '-m' ? tokens[module + 1] : tokens[module]?.slice(2);
  if (!/^Nuitka(?:\.__main__)?$/i.test(value ?? '')) return null;
  return { executable, kind: 'python' as const, args: tokens.slice(offset + 1, module), start: module + (tokens[module] === '-m' ? 2 : 1) };
}
function withoutRedirects(tokens: ShellToken[], issues: ImportIssue[]) {
  const result: ShellToken[] = [];
  for (let i = 0; i < tokens.length; i++) { const token = tokens[i]; if (!token.redirect) result.push(token);
    else { if (!token.value.includes('&') && tokens[i + 1]) i++; issues.push({ code: 'redirection', message: 'Shell 输入输出重定向未加入 Nuitka 配置. ', value: token.value }); }
  } return result;
}
export function parseNuitkaCommands(source: string, context: ParseContext = {}): ParsedNuitka[] {
  const shell = !context.shell || context.shell === 'auto' ? detectShell(source, context.platform === 'windows' ? 'powershell' : 'sh') : context.shell;
  const platform = context.platform ?? (shell === 'cmd' || /[a-zA-Z]:[\\/]/.test(source) ? 'windows' : 'linux');
  const values: Record<string, string> = Object.assign(Object.create(null), context.variables ?? {}); let cwd = context.cwd ?? ''; const stack: string[] = []; const issues: ImportIssue[] = [];
  if (context.filename) { const normalized = resolvePath('', context.filename); const directory = normalized.includes('/') ? normalized.replace(/\/[^/]*$/, '') : ''; if (!cwd) cwd = directory; if (directory) { values.PSScriptRoot = directory; values['~dp0'] = directory + '/'; } }
  const results: ParsedNuitka[] = [];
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
    const base = newNuitkaConfig(platform); base.shell = shell; base.cwd = cwd; base.launcher = { kind: launcher.kind, executable: launcher.executable, args: launcher.args }; base.python = launcher.kind === 'python' ? launcher.executable : '';
    const config = parseNuitkaArgv([...(/-run(?:\.exe)?$/i.test(launcher.executable)?['--run']:[]),...words.slice(launcher.start)], base, [...unresolved]);
    if (unresolved.size) currentIssues.push({ code: 'variables', message: '部分变量尚未解析. ', value: [...unresolved].join(', ') });
    if (cwd && !/^(?:[a-zA-Z]:\/|\/)/.test(cwd)) currentIssues.push({ code: 'relative-cwd', message: '工作目录仍为相对路径, 请确认其起始目录. ', value: cwd });
    if (launcher.kind === 'executable') currentIssues.push({ code: 'python-unselected', message: '命令使用 Nuitka 可执行文件启动; 保留原启动器, 选择 Python 后才改为模块启动. ' });
    config.mode = 'fine';
    if(config.inputs.length||config.options.main)currentIssues.push({code:'paths-unchecked',message:'路径已按工作目录还原; 当前插件没有文件系统读取权限, 尚未验证文件是否存在. '});
    results.push({ config, issues: currentIssues, variables: { ...values }, unresolved: [...unresolved], source: statement.raw });
  }
  if (!results.length) throw new Error('没有找到 Nuitka 命令. 支持 nuitka 或 python -m Nuitka. '); return results;
}
export function parseNuitkaCommand(source: string, context: ParseContext = {}) { const results = parseNuitkaCommands(source, context); if (results.length !== 1) throw new Error('包含多个 Nuitka 命令, 请选择要导入的一条. '); return results[0]; }
export function formatNuitkaCommand(config: NuitkaConfig, shell: CommandShell = config.shell): string {
  const module = Boolean(config.python) || config.launcher.kind === 'python';
  const program = config.python || config.launcher.executable || (module ? 'python' : 'nuitka'); const args = module ? [...config.launcher.args, '-m', 'nuitka', ...nuitkaArgv(config)] : nuitkaArgv(config);
  return (shell === 'powershell' ? '& ' : '') + [program, ...args].map(value => quoteArgument(value, shell)).join(' ');
}
export function exportNuitkaScript(config: NuitkaConfig, shell: CommandShell = config.shell) {
  const command = formatNuitkaCommand(config, shell); const quote = (value: string) => quoteArgument(value, shell);
  if (shell === 'cmd') return '@echo off\r\nsetlocal DisableDelayedExpansion\r\nchcp 65001 >nul\r\n' + (config.cwd ? `cd /d ${quote(config.cwd).replace(/%/g, '%%')}\r\nif errorlevel 1 exit /b %errorlevel%\r\n` : '') + command.replace(/%/g, '%%') + '\r\nexit /b %errorlevel%\r\n';
  if (shell === 'powershell') return "\uFEFF$ErrorActionPreference = 'Stop'\n" + (config.cwd ? `Set-Location -LiteralPath ${quote(config.cwd)}\n` : '') + command + '\nexit $LASTEXITCODE\n';
  return '#!/usr/bin/env sh\nset -eu\n' + (config.cwd ? `cd -- ${quote(config.cwd)}\n` : '') + 'exec ' + command + '\n';
}
export function unresolvedConfigVariables(config: NuitkaConfig) { const shell = config.shell; const values = [config.python, config.cwd, ...config.inputs, ...config.runArgs, ...Object.values(config.options).flatMap(v => Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])]; return [...new Set(values.flatMap(value => expandVariables(value, {}, shell).unresolved))]; }
export type PathReference={path:string;label:string;kind:'file'|'directory';output?:boolean;pattern?:boolean};
export function nuitkaPaths(config:NuitkaConfig):PathReference[]{
 const paths:PathReference[]=config.inputs.map(path=>({path:resolvePath(config.cwd,path),label:'入口脚本 / 包目录',kind:config.options.mode==='package'?'directory':'file'}));
 if(config.python||config.launcher.executable)paths.push({path:config.python||config.launcher.executable,label:'启动程序',kind:'file'});
 for(const def of Object.values(OPTION_BY_ALIAS)){
  const value=config.options[def.key];if(!value||typeof value==='boolean')continue;
  for(let path of Array.isArray(value)?value:[value]){
   let kind=def.path;
   if(['include-data-files','include-data-dir'].includes(def.key)){path=path.split('=')[0];kind=def.key==='include-data-dir'?'directory':'file';}
   if(def.key==='windows-icon-from-ico'){path=path.replace(/#[1-9]\d*$/,'');kind='file';}
   if(!kind)continue;
   paths.push({path:resolvePath(config.cwd,path),label:def.label,kind,output:def.output,pattern:/[*?{}]/.test(path)});
  }
 }
 return paths.filter((p,i)=>paths.findIndex(q=>q.path===p.path&&q.output===p.output)===i);
}
