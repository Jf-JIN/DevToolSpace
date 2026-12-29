import { OPTIONS, OPTION_BY_KEY } from './options.ts';
export type CommandShell = 'cmd' | 'powershell' | 'sh';
export type BuildPlatform = 'windows' | 'linux' | 'macos';
export type OptionValue = string | boolean | string[];
export type PyInstallerConfig = { schemaVersion: 1; mode: 'quick' | 'fine'; platform: BuildPlatform; shell: CommandShell; python: string;
  launcher: { kind: 'python' | 'executable'; executable: string; args: string[] }; cwd: string; inputs: string[]; options: Record<string, OptionValue>; specArgs: string[]; pendingVariables?: string[] };
export type ImportIssue = { code: string; message: string; value?: string };
export type ParsedPyInstaller = { config: PyInstallerConfig; issues: ImportIssue[]; variables: Record<string, string>; unresolved: string[]; source: string };
/** An editable draft can be incomplete. Build validation must not discard it on reload. */
export function isPyInstallerDraft(value: unknown): value is PyInstallerConfig {
  if (!value || typeof value !== 'object') return false;
  const config = value as PyInstallerConfig;
  const text = (item: unknown, limit = 8192): item is string => typeof item === 'string' && item.length <= limit && !item.includes('\0');
  const strings = (items: unknown, limit = 200): items is string[] => Array.isArray(items) && items.length <= limit && items.every(item => text(item));
  if (config.schemaVersion !== 1 || !['quick', 'fine'].includes(config.mode) || !['windows', 'linux', 'macos'].includes(config.platform) || !['cmd', 'powershell', 'sh'].includes(config.shell)) return false;
  if (![config.python, config.cwd].every(item => text(item, 4096)) || !strings(config.inputs) || !strings(config.specArgs)) return false;
  if (!config.launcher || !['python', 'executable'].includes(config.launcher.kind) || !text(config.launcher.executable, 4096) || !strings(config.launcher.args, 64)) return false;
  if (config.pendingVariables !== undefined && !strings(config.pendingVariables)) return false;
  if (!config.options || typeof config.options !== 'object' || Array.isArray(config.options)) return false;
  return Object.entries(config.options).every(([key, item]) => {
    const option = Object.prototype.hasOwnProperty.call(OPTION_BY_KEY, key) ? OPTION_BY_KEY[key] : undefined;
    return option && (option.kind === 'flag' ? typeof item === 'boolean' : ['list', 'mapping', 'repeat-choice'].includes(option.kind) ? strings(item) : text(item));
  });
}
export function newPyInstallerConfig(platform: BuildPlatform = 'windows'): PyInstallerConfig { return { schemaVersion: 1, mode: 'quick', platform, shell: platform === 'windows' ? 'powershell' : 'sh', python: '', launcher: { kind: 'python', executable: '', args: [] }, cwd: '', inputs: [], options: {}, specArgs: [] }; }
export function optionText(config: PyInstallerConfig, key: string) { const value = config.options[key]; return typeof value === 'string' ? value : ''; }
export function optionList(config: PyInstallerConfig, key: string) { const value = config.options[key]; return Array.isArray(value) ? value : []; }
export function isSpec(config: PyInstallerConfig) { return config.inputs[0]?.endsWith('.spec') ?? false; }
export function setOption(config: PyInstallerConfig, key: string, value: OptionValue | undefined) {
  if (value === undefined || value === false) delete config.options[key]; else config.options[key] = value;
  if (value === true) { const opposite = ({ onefile: 'onedir', onedir: 'onefile', console: 'windowed', windowed: 'console' } as Record<string, string>)[key]; if (opposite) delete config.options[opposite]; }
}
export function validateMapping(value: string, platform: BuildPlatform): [string, string] {
  const separators: number[] = [];
  for (let i = 0; i < value.length; i++) if ((value[i] === ':' && !(i === 1 && /^[a-zA-Z]$/.test(value[0]) && /[/\\]/.test(value[2] ?? ''))) || (platform === 'windows' && value[i] === ';')) separators.push(i);
  if (separators.length !== 1) throw new Error('资源映射需要 SOURCE:DEST 格式. '); const index = separators[0]; const source = value.slice(0, index), target = value.slice(index + 1);
  if (!source || !target) throw new Error('资源映射的源路径和目标目录都不能为空. '); return [source, target];
}
export function validateWindowsResource(value: string) {
  const parts = value.split(',');
  if (parts.length > 4 || !parts[0]?.trim()) throw new Error('资源格式为 FILE[,TYPE[,NAME[,LANGUAGE]]]. ');
  if (!/\.(?:exe|dll)$/i.test(parts[0]) && (!parts[1]?.trim() || !parts[2]?.trim())) throw new Error('普通数据文件需要同时指定资源类型和名称. ');
  return parts;
}
export function validateIcon(value: string) {
  if (!value.trim()) throw new Error('请填写图标路径或使用 NONE. ');
  const comma = value.lastIndexOf(',');
  if (comma >= 0 && /\.(?:exe|dll)$/i.test(value.slice(0, comma)) && !/^[+-]?\d+$/.test(value.slice(comma + 1))) throw new Error('图标资源 ID 必须为整数. ');
}
export function hasPendingValue(value: string, names: readonly string[] = []) { const refs = [...value.matchAll(/%(~[a-zA-Z]*[0-9])|%([^%\r\n]+)%|!([^!\r\n]+)!|\$\{([^}]+)\}|\$(env:\w+|[a-zA-Z_]\w*)/g)].map(match => match.slice(1).find(Boolean)?.replace(/^env:/i, '')); return names.some(name => refs.includes(name.replace(/^env:/i, ''))); }
export function validatePyInstaller(config: PyInstallerConfig, allowPendingValues = false) {
  if (!config || config.schemaVersion !== 1 || !Array.isArray(config.inputs) || !Array.isArray(config.specArgs) || !config.options || typeof config.options !== 'object') throw new Error('PyInstaller 配置格式不正确. ');
  if (!['quick', 'fine'].includes(config.mode) || !config.launcher || !['python', 'executable'].includes(config.launcher.kind) || !Array.isArray(config.launcher.args) || Array.isArray(config.options)) throw new Error('PyInstaller 启动配置格式不正确. ');
  if (config.pendingVariables !== undefined && (!Array.isArray(config.pendingVariables) || config.pendingVariables.some(value => typeof value !== 'string'))) throw new Error('待解析变量格式不正确. ');
  for (const value of [config.python, config.cwd, config.launcher.executable, ...config.launcher.args]) if (typeof value !== 'string' || value.length > 4096 || /[\0\r\n]/.test(value)) throw new Error('Python 路径、工作目录或启动参数不正确. ');
  if (!['windows', 'linux', 'macos'].includes(config.platform) || !['cmd', 'powershell', 'sh'].includes(config.shell)) throw new Error('无效的平台或命令格式. ');
  if (!config.options.help && !config.options.version && !config.inputs.length) throw new Error('需要至少一个入口脚本或一个 SPEC 文件. ');
  for (const [key, value] of Object.entries(config.options)) {
    const option = Object.prototype.hasOwnProperty.call(OPTION_BY_KEY, key) ? OPTION_BY_KEY[key] : undefined; if (!option) throw new Error(`PyInstaller 不支持参数 --${key}. `);
    if (isSpec(config) && !option.spec && !option.defaultSpec && (Array.isArray(value) ? value.length > 0 : value !== false)) throw new Error(`SPEC 构建不接受 --${key}; 请在 SPEC 文件中配置. `);
    if (option.kind === 'flag') { if (typeof value !== 'boolean') throw new Error(`--${key} 不接受参数值. `); continue; }
    const repeated = ['list', 'mapping', 'repeat-choice'].includes(option.kind); if (repeated ? !Array.isArray(value) : typeof value !== 'string') throw new Error(`--${key} 参数格式不正确. `);
    for (const item of Array.isArray(value) ? value : [value]) {
      if (typeof item !== 'string' || item.includes('\0')) throw new Error(`--${key} 需要文本参数. `);
      const pending = hasPendingValue(item, config.pendingVariables);
      if (pending && allowPendingValues) continue;
      if (option.choices && !option.choices.includes(item)) throw new Error(pending ? `请先补全 --${key} 的变量值. ` : `--${key} 的值应为 ${option.choices.join(' / ')}. `);
      if (option.kind === 'mapping') { if (pending) throw new Error(`请先补全 --${key} 的资源映射变量. `); validateMapping(item, config.platform); }
      if (key === 'resource') { if (pending) throw new Error('请先补全 Windows 资源变量. '); validateWindowsResource(item); }
      if (key === 'icon') validateIcon(item);
    }
    if (isSpec(config) && !option.spec && !option.defaultSpec && (Array.isArray(value) ? value.length : value !== undefined)) throw new Error(`SPEC 构建不接受 --${key}; 请在 SPEC 文件中配置. `);
  }
  if (isSpec(config) && (config.options.onefile || config.options.windowed)) throw new Error('SPEC 构建不接受 --onefile / --windowed; 请在 SPEC 文件中配置. ');
  if (config.inputs.some(v => typeof v !== 'string' || !v || v.includes('\0')) || config.specArgs.some(v => typeof v !== 'string' || v.includes('\0'))) throw new Error('入口文件或 SPEC 参数不正确. ');
  if (!allowPendingValues && config.pendingVariables?.length) { const values = [config.python, config.cwd, ...config.inputs, ...config.specArgs, ...Object.values(config.options).flatMap(value => Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])]; const pending = config.pendingVariables.filter(name => values.some(value => hasPendingValue(value, [name]))); if (pending.length) throw new Error(`请先补全变量: ${pending.join(', ')}. `); }
}
export function pyInstallerArgv(config: PyInstallerConfig): string[] {
  validatePyInstaller(config);
  if (config.options.help) return ['--help']; if (config.options.version) return ['--version'];
  const args: string[] = [];
  for (const option of OPTIONS) { const value = config.options[option.key]; if (value === undefined || value === false) continue;
    if (option.kind === 'flag') args.push('--' + option.key); else for (const item of Array.isArray(value) ? value : [String(value)]) { if (item.startsWith('-')) args.push('--' + option.key + '=' + item); else args.push('--' + option.key, item); }
  }
  args.push(...config.inputs); if (config.specArgs.length) args.push('--', ...config.specArgs); return args;
}
export function displayName(config: PyInstallerConfig) { return optionText(config, 'name') || (config.inputs[0]?.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'app'); }
