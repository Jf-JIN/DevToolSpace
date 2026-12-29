import type { StepBody } from '../types/index';

export function commandText(body: StepBody): string {
  if (body.type !== 'LocalCommand' && body.type !== 'RemoteCommand') return '';
  const { source, kind } = body.config;
  if (body.config.interpreter && (kind === 'Custom' || source?.type === 'script')) {
    const interpreter = body.config.interpreter;
    const quote = (value: string) => interpreter.syntax === 'batch' ? `"${value.replace(/"/g, '""')}"`
      : interpreter.syntax === 'powershell' || /^[A-Za-z]:[\\/]/.test(interpreter.executable) ? `'${value.replace(/'/g, "''")}'` : `'${value.replace(/'/g, "'\\''")}'`;
    const prefix = source?.type === 'script' ? interpreter.script_args : interpreter.command_args;
    return [quote(interpreter.executable), prefix.trim(), quote(source?.type === 'script' ? source.path : body.config.command), source?.type === 'script' ? source.arguments.trim() : ''].filter(Boolean).join(' ');
  }
  if (source?.type !== 'script') return body.config.command;
  const path = source.path;
  const quote = kind === 'Cmd' ? `"${path.replace(/"/g, '""')}"` : kind === 'PowerShell7' || kind === 'WindowsPowerShell'
    ? `'${path.replace(/'/g, "''")}'` : `'${path.replace(/'/g, "'\\''")}'`;
  const executable = kind === 'PowerShell7' || kind === 'WindowsPowerShell' ? '&' : kind === 'Cmd' ? 'call' : kind === 'Sh' ? 'sh' : 'bash';
  return `${executable} ${quote}${source.arguments.trim() ? ' ' + source.arguments.trim() : ''}`;
}
