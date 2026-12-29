import type { CommandKind, StepBody, TaskState } from '../types';
import type { IconName } from '../components/Icon';
export const STEP_LABEL: Record<StepBody['type'], string> = { LocalCommand: '本地命令', RemoteCommand: '远端命令', Upload: '上传文件', Download: '下载文件' };
export const STEP_ICON: Record<StepBody['type'], IconName> = { LocalCommand: 'terminal', RemoteCommand: 'server', Upload: 'upload', Download: 'download' };
export const STATE_LABEL: Record<TaskState, string> = { Pending: '等待中', Running: '运行中', Success: '成功', Failed: '失败', Skipped: '已跳过', Cancelled: '已取消' };
export const SHELLS: { value: CommandKind; label: string }[] = [
  { value: 'WindowsPowerShell', label: 'Windows PowerShell' }, { value: 'PowerShell7', label: 'PowerShell 7' },
  { value: 'Cmd', label: 'Command Prompt' }, { value: 'Bash', label: 'Bash' }, { value: 'Sh', label: 'Sh' },
];
