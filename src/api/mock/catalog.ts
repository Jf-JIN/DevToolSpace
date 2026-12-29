import { readCache, writeCache } from '../../utils/cache.ts';
import type { PluginInfo, TemplateDraft, TemplateInfo, WorkProject } from '../../types/index';
import { TEMPLATE_INFO } from '../../constants/workspace.ts';
import { previewId as id } from '../../utils/id.ts';
import { duplicateProject, newProject } from './factories.ts';
import { validateWorkspace } from './plan.ts';

type Catalog = { templates: TemplateInfo[]; plugins: PluginInfo[] };
const key = 'devtoolspace.ui-simulator.catalog.v1';
let memory: Catalog | null = null;
if (typeof window !== 'undefined') window.addEventListener('desktop-cache-hydrated',()=>{memory=null;});
function read(): Catalog {
  if (!memory) {
    const cached = readCache(key);
    memory = cached ? JSON.parse(cached) as Catalog : { templates: [], plugins: [] };
  }
  return structuredClone(memory);
}
function save(value: Catalog) { writeCache(key, JSON.stringify(value)); memory = value; }
export function listTemplates(): TemplateInfo[] { return [...TEMPLATE_INFO.map(item => ({ ...item, origin: 'builtin' as const })), ...read().templates]; }
export function saveTemplate(draft: TemplateDraft, templateId?: string, transaction?: Catalog): TemplateInfo {
  if (!draft || typeof draft.name !== 'string' || (draft.description !== undefined && typeof draft.description !== 'string')) throw new Error('模板需要文本格式的名称和说明. ');
  const catalog = transaction ?? read(); const name = draft.name.trim();
  if (!name || name.length > 64) throw new Error('模板名称应为 1–64 个字符. ');
  if ([...TEMPLATE_INFO, ...catalog.templates].some(item => item.id !== templateId && item.name === name)) throw new Error('模板名称已存在. ');
  if (templateId && !catalog.templates.some(item => item.id === templateId)) throw new Error('只能编辑自建模板. ');
  const original = catalog.templates.find(item => item.id === templateId);
  const project = draft.empty ? newProject('blank', name) : draft.project ? structuredClone(draft.project) : original?.project ?? newProject('blank', name);
  if (draft.flowId) {
    const flow = project.flows.find(flow => flow.flow_id === draft.flowId); if (!flow) throw new Error('模板来源流程不存在. ');
    const steps = new Set(flow.steps.map(step => step.step_id)); flow.depends_on = [];
    flow.steps.forEach(step => { step.depends_on = step.depends_on.filter(id => steps.has(id)); }); project.flows = [flow];
  }
  if (!project || !Array.isArray(project.flows) || !Array.isArray(project.ssh_bindings)) throw new Error('模板的项目、流程或服务器配置不完整. ');
  validateWorkspace({ schema_version: 1, revision: 1, projects: [project], settings: { max_concurrent: 3, environments: [...new Set([project.environment, ...project.ssh_bindings.map(binding => binding.env_name)])].map(name => ({ name, protected: false })) } });
  const template: TemplateInfo = { id: templateId ?? id(), name, description: (draft.description ?? '').trim(), category: '自建模板', origin: 'custom', project, createdAt: original?.createdAt ?? new Date().toISOString() };
  catalog.templates = [...catalog.templates.filter(item => item.id !== template.id), template]; if (!transaction) save(catalog); return structuredClone(template);
}
export function importTemplates(text: string): TemplateInfo[] {
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('模板不是有效的 JSON. '); }
  const drafts = Array.isArray(value) ? value : [value]; if (!drafts.length) throw new Error('模板包为空. ');
  const catalog = read(); const imported = drafts.map(draft => saveTemplate(draft as TemplateDraft, undefined, catalog)); save(catalog); return imported;
}
export function templatePackages(ids: string[]) { return listTemplates().filter(item => ids.includes(item.id)).map(item => ({ ...item, project: item.project ?? projectFromTemplate(item.id, item.name) })); }
export function removeTemplates(ids: string[]) { const catalog = read(); if (ids.some(id => !catalog.templates.some(item => item.id === id))) throw new Error('内置模板不能删除. '); catalog.templates = catalog.templates.filter(item => !ids.includes(item.id)); save(catalog); }
export function projectFromTemplate(templateId: string, name: string): WorkProject {
  const template = read().templates.find(item => item.id === templateId);
  if (!template) return newProject(templateId, name);
  const project = duplicateProject(template.project!); project.name = name; return project;
}
export function listPlugins(): PluginInfo[] { return read().plugins; }
export function importPlugin(text: string, transaction?: Catalog): PluginInfo {
  let value: Partial<PluginInfo>; try { value = JSON.parse(text); } catch { throw new Error('插件清单不是有效 JSON. '); }
  if (!value || typeof value !== 'object' || typeof value.name !== 'string' || !value.name.trim() || typeof value.version !== 'string' || !['pyinstaller', 'command'].includes(value.kind ?? '')) throw new Error('插件清单需要 name、version 与 kind(command 或 pyinstaller). ');
  if (value.kind === 'command' && (typeof value.command !== 'string' || !value.command.trim())) throw new Error('命令插件需要填写 command. ');
  const catalog = transaction ?? read(); if (catalog.plugins.some(item => item.name === value.name)) throw new Error('该插件已导入, 请使用不同名称. ');
  const plugin: PluginInfo = { id: id(), name: value.name.trim(), version: value.version, description: value.description ?? '', author: value.author ?? '本地插件', enabled: true, kind: value.kind as PluginInfo['kind'], command: value.command };
  catalog.plugins.push(plugin); if (!transaction) save(catalog); return plugin;
}
export function importPlugins(text: string): PluginInfo[] {
  let value: unknown; try { value = JSON.parse(text); } catch { throw new Error('插件清单不是有效 JSON. '); }
  const drafts = Array.isArray(value) ? value : [value]; if (!drafts.length) throw new Error('插件包为空. ');
  const catalog = read(); const imported = drafts.map(draft => importPlugin(JSON.stringify(draft), catalog)); save(catalog); return imported;
}
export function updatePlugin(pluginId: string, enabled: boolean) { const catalog = read(); const item = catalog.plugins.find(item => item.id === pluginId); if (!item) throw new Error('插件不存在. '); item.enabled = enabled; save(catalog); }
export function removePlugins(ids: string[]) { const catalog = read(); catalog.plugins = catalog.plugins.filter(item => !ids.includes(item.id)); save(catalog); }
