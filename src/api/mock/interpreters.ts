import type { InterpreterProbeEntry, InterpreterProbeTarget } from '../../types/index';
export function initialInterpreterProbe(target: InterpreterProbeTarget, localPlatform: string): InterpreterProbeEntry[] {
  const windows = target.type === 'local' && localPlatform === 'windows';
  const entries = windows ? [
    ['cmd', 'cmd.exe', '10.0.26100'],
    ['powershell', 'powershell.exe', '5.1.26100'],
    ['pwsh', 'pwsh.exe', '7.5.0'],
    ['python', 'python.exe', '3.13.1'],
    ['node', 'node.exe', '22.24.0'],
    ['git', 'git.exe', '2.47.0'],
  ] : [
    ['sh', '/bin/sh', null], ['bash', '/bin/bash', '5.2.21'], ['dash', '/bin/dash', null],
    ['python3', '/usr/bin/python3', '3.12.3'], ['node', '/usr/bin/node', '22.24.0'], ['git', '/usr/bin/git', '2.43.0'],
  ];
  return entries.map(([name, path, version]) => ({ name: name!, path, version, available: true }));
}
export function refreshedInterpreterProbe(target: InterpreterProbeTarget, localPlatform: string): InterpreterProbeEntry[] {
  if (target.type === 'remote' && !target.binding.config.host.trim()) throw new Error('请先配置目标服务器地址. ');
  const entries = initialInterpreterProbe(target, localPlatform);
  if (target.type === 'local' && localPlatform === 'windows') entries.push({ name: 'pwsh', path: './tools/powershell/pwsh.exe', version: '7.4.6', available: true });
  else entries.push({ name: 'zsh', path: '/usr/bin/zsh', version: '5.9', available: true });
  entries.push({ name: 'nu', path: null, version: null, available: false });
  return entries;
}
