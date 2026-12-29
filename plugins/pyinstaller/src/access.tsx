import {usePluginText} from './localization';
import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode } from 'react';
const Context = createContext<readonly string[] | null>(null);
const names: Record<string, string> = { 'ui.dialogs': '文件对话框', 'ui.clipboard': '剪贴板写入', storage: '插件存储', 'workspace.read': '读取项目', 'workspace.write': '添加流程步骤', 'workspace.variables': '读取项目变量', 'backend.pyinstaller.inspect': 'Python 检测', 'backend.pyinstaller.files': '文件检查', 'backend.pyinstaller.build': '构建与取消' };
export function permissionReason(granted: readonly string[], permission: string, tr:(s:string)=>string = s=>s) { return granted.includes(permission) ? '' : `请先在插件设置中授权“${tr(names[permission] ?? permission)}”`; }
export function PluginAccess({ permissions, children }: { permissions: readonly string[]; children: ReactNode }) { return <Context.Provider value={permissions}>{children}</Context.Provider>; }
export function usePluginAccess() { const tr=usePluginText();const granted = useContext(Context); return { has: (permission: string) => granted === null || granted.includes(permission), reason: (permission: string) => granted === null ? '' : tr(permissionReason(granted, permission,tr)) }; }
export function CapabilityButton({ permission, disabled, title, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { permission: string }) {
  const tr=usePluginText();const access = usePluginAccess(); return <button {...props} disabled={disabled || !access.has(permission)} title={access.reason(permission) || (title?tr(title):undefined)} />;
}
