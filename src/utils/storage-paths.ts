export type StorageMode = 'system' | 'portable' | 'custom';
export type StorageChoice = { mode: StorageMode; configDir?: string; stateDir?: string; overwrite?: boolean };
export type StoragePaths = { mode: StorageMode; configDir: string; stateDir: string; systemConfigDir: string; systemStateDir: string; executableDir: string; platform: string; version: string };
export function previewStoragePaths(choice: StorageChoice = { mode: 'system' }, platform = 'windows'): StoragePaths {
  const windows = platform === 'windows'; const join = windows ? '\\' : '/';
  const systemConfigDir = windows ? '%LOCALAPPDATA%\\DevToolSpace' : '~/.config/DevToolSpace';
  const systemStateDir = windows ? '%LOCALAPPDATA%\\DevToolSpace\\state' : '~/.local/state/DevToolSpace';
  const executableDir = windows ? '<程序目录>' : '<程序目录>';
  return { mode: choice.mode, configDir: choice.mode === 'custom' ? choice.configDir ?? '' : choice.mode === 'portable' ? executableDir : systemConfigDir,
    stateDir: choice.mode === 'custom' ? choice.stateDir ?? '' : choice.mode === 'portable' ? executableDir + join + 'state' : systemStateDir,
    systemConfigDir, systemStateDir, executableDir, platform, version: '0.1.0' };
}
export function validateStorageChoice(choice: StorageChoice, platform: string) {
  if (!['system', 'portable', 'custom'].includes(choice.mode)) throw new Error('配置目录模式无效. ');
  if (choice.mode !== 'custom') return;
  const absolute = (path: string) => platform === 'windows' ? /^[A-Za-z]:[\\/]|^\\\\[^\\]+\\[^\\]+/.test(path) : path.startsWith('/');
  if (!choice.configDir?.trim() || !choice.stateDir?.trim() || !absolute(choice.configDir) || !absolute(choice.stateDir)) throw new Error('配置目录和运行记录目录都必须是绝对路径. ');
}
