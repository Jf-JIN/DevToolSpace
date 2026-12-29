/** Client-side draft edits; persistence and execution are validated by Rust. */
import { copyStepTo, type CopyStepOptions } from '../utils/ui-model.ts';
import { duplicateProject, newBinding, newFlow, newStep } from './mock/factories.ts';
import { importPlugin, importPlugins, importTemplates, listPlugins, listTemplates, projectFromTemplate, removePlugins, removeTemplates, saveTemplate, templatePackages, updatePlugin } from './mock/catalog.ts';
import { flushCache } from '../utils/cache.ts';
import type { TemplateDraft, WorkProject, Workspace } from '../types/index';
import type { WorkStep } from '../types/index';
function nativeDefault(step: WorkStep) { const body = step.step_config.body; if (body.type === 'LocalCommand' && body.config.kind === 'PowerShell7' && !body.config.interpreter) { const windows = typeof navigator !== 'undefined' && /Win/i.test(navigator.userAgent); body.config.kind = windows ? 'WindowsPowerShell' : 'Sh'; if (!windows && body.config.command === 'Get-ChildItem ./target/release') body.config.command = 'ls -la ./target/release'; } return step; }
function name(value: string) { if (!value.trim() || value.length > 64) throw new Error('名称应为 1–64 个字符. '); return value.trim(); }
async function durable<T>(action: () => T): Promise<T> { const value = action(); await flushCache(); return value; }
export const draftApi = {
  createProject: async (template: string, value: string) => { const project = projectFromTemplate(template, name(value)); if (['blank', 'local', 'deploy'].includes(template)) project.flows.forEach(flow => flow.steps.forEach(nativeDefault)); return project; },
  createFlow: async (value: string) => newFlow(name(value)),
  createStep: async (value: string) => nativeDefault(newStep(name(value))),
  createBinding: async (value: string, environment: string) => newBinding(name(value), environment),
  duplicateProject: async (project: WorkProject) => duplicateProject(project),
  copyStepTo: async (workspace: Workspace, projectId: string, stepId: string, options: CopyStepOptions) => { const next = structuredClone(workspace); const step = copyStepTo(next, projectId, stepId, options); return { workspace: next, step }; },
  templates: async () => listTemplates(), saveTemplate: (draft: TemplateDraft, templateId?: string) => durable(() => saveTemplate(draft, templateId)),
  removeTemplates: (ids: string[]) => durable(() => removeTemplates(ids)), importTemplates: (text: string) => durable(() => importTemplates(text)), templatePackages: async (ids: string[]) => templatePackages(ids),
  plugins: async () => listPlugins(), importPlugin: (text: string) => durable(() => importPlugin(text)), importPlugins: (text: string) => durable(() => importPlugins(text)),
  updatePlugin: (id: string, enabled: boolean) => durable(() => updatePlugin(id, enabled)), removePlugins: (ids: string[]) => durable(() => removePlugins(ids)),
  pluginCommand: async (pluginId: string, values: { entry: string; name: string; onefile: boolean; windowed: boolean; icon: string }) => {
    const plugin = listPlugins().find(item => item.id === pluginId); if (!plugin?.enabled) throw new Error('插件未启用或已移除. ');
    if (plugin.kind === 'command') return plugin.command!;
    if (!values.entry.trim() || !values.name.trim()) throw new Error('请填写入口脚本与程序名称. ');
    const quote = (value: string) => "'" + value.replace(/'/g, "''") + "'";
    return ['pyinstaller', values.onefile ? '--onefile' : '--onedir', values.windowed ? '--windowed' : '--console', '--name', quote(values.name.trim()), values.icon.trim() ? '--icon ' + quote(values.icon.trim()) : '', quote(values.entry.trim())].filter(Boolean).join(' ');
  },
};
