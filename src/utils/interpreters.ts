import type { CommandKind, InterpreterCandidate, InterpreterConfig, InterpreterProbeEntry, InterpreterProbeTarget, InterpreterSyntax } from '../types/index';
const kinds: Record<string, CommandKind> = { cmd: 'Cmd', powershell: 'WindowsPowerShell', pwsh: 'PowerShell7', bash: 'Bash', sh: 'Sh' };
const labels: Record<string, string> = { cmd: 'Command Prompt', powershell: 'Windows PowerShell', pwsh: 'PowerShell 7', bash: 'Bash', sh: 'Sh', python: 'Python', python3: 'Python 3', node: 'Node.js', deno: 'Deno', bun: 'Bun', java: 'Java', nu: 'Nushell' };
const tools = new Set(['git', 'cargo', 'rustc', 'gcc', 'g++', 'clang', 'cmake', 'make', 'docker', 'podman']);
const shellNames = new Set(['sh', 'bash', 'dash', 'zsh', 'fish', 'ash', 'ksh', 'csh', 'tcsh', 'nu', 'wsl']);
export const INTERPRETER_SYNTAX: { value: InterpreterSyntax; label: string }[] = [
  { value: 'plain', label: '纯文本' }, { value: 'powershell', label: 'PowerShell' }, { value: 'shell', label: 'Shell' }, { value: 'batch', label: 'CMD' }, { value: 'python', label: 'Python' }, { value: 'javascript', label: 'JavaScript' },
];
export function interpreterId(name: string, executable: string) {
  const path = /^[A-Za-z]:[\\/]|^\\\\/.test(executable) ? executable.replace(/\\/g, '/').toLowerCase() : executable;
  return JSON.stringify([name.toLowerCase(), path]);
}
function syntaxFor(name: string): InterpreterSyntax {
  if (name === 'powershell' || name === 'pwsh') return 'powershell';
  if (name === 'cmd') return 'batch';
  if (name === 'python' || name === 'python3') return 'python';
  if (['node', 'deno', 'bun'].includes(name)) return 'javascript';
  return shellNames.has(name) ? 'shell' : 'plain';
}
/** Matches both user-supplied probe scripts: name, path, version, available. */
export function parseInterpreterProbe(output: unknown): InterpreterCandidate[] {
  let value = output;
  if (typeof value === 'string') { try { value = JSON.parse(value.replace(/^\uFEFF/, '')); } catch { throw new Error('解释器探针返回的内容不是有效 JSON. '); } }
  if (!Array.isArray(value)) throw new Error('解释器探针应返回 JSON 数组. ');
  const result = new Map<string, InterpreterCandidate>();
  for (const raw of value) {
    const entry = raw as InterpreterProbeEntry;
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || typeof entry.available !== 'boolean'
      || (entry.path !== null && typeof entry.path !== 'string') || (entry.version !== null && typeof entry.version !== 'string')) throw new Error('解释器候选项格式无效. ');
    if (!entry.available) continue;
    if (!entry.path?.trim()) throw new Error(`解释器「${entry.name}」缺少可执行文件路径. `);
    const name = entry.name.trim().toLowerCase(); if (tools.has(name)) continue;
    const path = entry.path.trim(); const id = interpreterId(name, path);
    result.set(id, { id, name, path, version: entry.version, kind: kinds[name] ?? 'Custom', label: labels[name] ?? entry.name.trim(), syntax: syntaxFor(name) });
  }
  return [...result.values()];
}
export function customInterpreter(): InterpreterConfig { return { source: 'custom', name: 'Custom', executable: '', command_args: '-c', script_args: '', syntax: 'plain' }; }
export function interpreterConfig(candidate: InterpreterCandidate): InterpreterConfig {
  const powershell = candidate.syntax === 'powershell'; const cmd = candidate.kind === 'Cmd';
  const commandArgs = powershell ? '-NoProfile -Command' : cmd ? '/D /S /C' : candidate.name === 'deno' ? 'eval' : ['node', 'bun', 'ruby', 'perl', 'lua'].includes(candidate.name) ? '-e' : candidate.name === 'php' ? '-r' : candidate.syntax === 'plain' ? '' : '-c';
  const scriptArgs = powershell ? '-NoProfile -File' : cmd ? '/D /S /C' : ['deno', 'bun'].includes(candidate.name) ? 'run' : '';
  return { source: 'probe', name: candidate.name, executable: candidate.path, command_args: commandArgs, script_args: scriptArgs, syntax: candidate.syntax };
}
export function validInterpreterConfig(value: InterpreterConfig) {
  return Boolean(value && ['probe', 'custom'].includes(value.source) && ['name', 'executable', 'command_args', 'script_args'].every(key => typeof value[key as keyof InterpreterConfig] === 'string') && INTERPRETER_SYNTAX.some(item => item.value === value.syntax));
}
export function interpreterTargetKey(target: InterpreterProbeTarget | null, localPlatform: string) {
  return !target ? '' : target.type === 'local' ? `local:${localPlatform}` : JSON.stringify(['remote', target.binding.binding_id, target.binding.config]);
}
