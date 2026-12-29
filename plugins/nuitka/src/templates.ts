import { OPTION_BY_KEY } from './options.ts';
import { hasPendingValue, isNuitkaDraft, newNuitkaConfig, setOption, type OptionValue, type NuitkaConfig } from './model.ts';

export const TEMPLATE_STORAGE_KEY = 'nuitka.templates.v1';
export const TEMPLATE_FORMAT = 'devtoolspace.nuitka.templates';
export const TEMPLATE_FIELDS = { interpreter: 'Python / 启动方式', platform: '构建平台', shell: '命令格式', mode: '配置界面', cwd: '工作目录', inputs: '入口脚本 / 包目录', runArgs: '程序运行参数' } as const;
export type TemplateField = keyof typeof TEMPLATE_FIELDS;
export type TemplateValues = Partial<Pick<NuitkaConfig, 'python' | 'launcher' | 'platform' | 'shell' | 'mode' | 'cwd' | 'inputs' | 'runArgs' | 'pendingVariables'>> & { options: Record<string, OptionValue | null> };
export type NuitkaTemplate = { id: string; name: string; values: TemplateValues };
export type TemplateLibrary = { schemaVersion: 1; format: typeof TEMPLATE_FORMAT; defaultId: string | null; templates: NuitkaTemplate[] };
export const emptyTemplateLibrary = (): TemplateLibrary => ({ schemaVersion: 1, format: TEMPLATE_FORMAT, defaultId: null, templates: [] });
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const fingerprint = (value: unknown) => JSON.stringify(value);
function templateId() { return 'template-' + (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)); }
function bounded(value: unknown) { if (new TextEncoder().encode(JSON.stringify(value)).length > 60 * 1024) throw new Error('参数模板总大小不能超过 60 KiB, 请减少保存的路径、资源列表或模板数量. '); }
export function templateFields(template: NuitkaTemplate): TemplateField[] { return (Object.keys(TEMPLATE_FIELDS) as TemplateField[]).filter(key => own(template.values, key === 'interpreter' ? 'python' : key)); }
export function applyTemplate(config: NuitkaConfig, template: NuitkaTemplate): NuitkaConfig {
  const next = structuredClone(config), values = template.values;
  for (const key of ['python', 'launcher', 'platform', 'shell', 'mode', 'cwd', 'inputs', 'runArgs'] as const) if (own(values, key)) Object.assign(next, { [key]: structuredClone(values[key]) });
  for (const key of Object.keys(values.options)) delete next.options[key];
  for (const [key, value] of Object.entries(values.options)) if (value !== null) setOption(next, key, structuredClone(value));
  const pending = [...new Set([...(next.pendingVariables ?? []), ...(values.pendingVariables ?? [])])];
  if (pending.length) next.pendingVariables = pending;
  return next;
}
export function captureTemplate(name: string, config: NuitkaConfig, fields: readonly TemplateField[], options: readonly string[], id = templateId()): NuitkaTemplate {
  const values: TemplateValues = { options: {} };
  for (const key of fields) {
    if (key === 'interpreter') { values.python = config.python; values.launcher = structuredClone(config.launcher); }
    else Object.assign(values, { [key]: structuredClone(config[key]) });
  }
  for (const key of options) { if (!own(OPTION_BY_KEY, key)) throw new Error(`未知的 Nuitka 参数 --${key}`); values.options[key] = own(config.options, key) ? structuredClone(config.options[key]) : null; }
  const strings = [values.python, values.cwd, ...(values.inputs ?? []), ...(values.runArgs ?? []), ...Object.values(values.options).flatMap(value => typeof value === 'string' ? [value] : Array.isArray(value) ? value : [])].filter((v): v is string => typeof v === 'string');
  const pending = config.pendingVariables?.filter(key => strings.some(value => hasPendingValue(value, [key]))); if (pending?.length) values.pendingVariables = [...pending];
  return validateTemplate({ id, name: name.trim(), values });
}
function validateTemplate(input: unknown): NuitkaTemplate {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('参数模板必须为对象. ');
  const t = input as NuitkaTemplate;
  if (typeof t.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(t.id) || typeof t.name !== 'string' || !t.name.trim() || t.name.length > 80) throw new Error('模板需要有效的标识和名称, 名称最多 80 个字符. ');
  const values = t.values;
  if (!values || typeof values !== 'object' || Array.isArray(values) || !values.options || typeof values.options !== 'object' || Array.isArray(values.options)) throw new Error('模板 values / options 格式不正确. ');
  const allowed = ['python','launcher','platform','shell','mode','cwd','inputs','runArgs','pendingVariables','options'];
  if (Object.keys(values).some(key => !allowed.includes(key)) || own(values, 'python') !== own(values, 'launcher')) throw new Error('模板包含未知字段, 或 Python 与启动方式不完整. ');
  if (Object.keys(values.options).some(key => !own(OPTION_BY_KEY, key))) throw new Error('模板包含当前 Nuitka 不支持的参数. ');
  for (const pair of [['follow-imports','nofollow-imports'],['container-isolated','container-no-isolated'],['help','version']]) if (values.options[pair[0]] === true && values.options[pair[1]] === true) throw new Error(`--${pair[0]} 和 --${pair[1]} 不能同时启用. `);
  const candidate = { ...newNuitkaConfig(), ...structuredClone(values), schemaVersion: 1, options: Object.fromEntries(Object.entries(values.options).filter(([,v]) => v !== null)) };
  if (!isNuitkaDraft(candidate)) throw new Error('模板参数类型、平台、路径或列表格式不正确. ');
  return { id: t.id, name: t.name.trim(), values: structuredClone(values) };
}
export function parseTemplateLibrary(input: unknown): TemplateLibrary {
  if (input === null || input === undefined) return emptyTemplateLibrary();
  bounded(input); const value = input as TemplateLibrary;
  if (typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1 || value.format !== TEMPLATE_FORMAT || !Array.isArray(value.templates) || value.templates.length > 20 || value.defaultId !== null && typeof value.defaultId !== 'string') throw new Error('参数模板文件格式不正确, 最多保存 20 个模板. ');
  const templates = value.templates.map(validateTemplate);
  if (new Set(templates.map(t => t.id)).size !== templates.length) throw new Error('模板标识不能重复. ');
  if (value.defaultId && !templates.some(t => t.id === value.defaultId)) throw new Error('默认模板引用不存在. ');
  return { schemaVersion: 1, format: TEMPLATE_FORMAT, defaultId: value.defaultId, templates };
}
export function putTemplate(library: TemplateLibrary, template: NuitkaTemplate, asDefault = library.defaultId === template.id): TemplateLibrary {
  return parseTemplateLibrary({ ...library, defaultId: asDefault ? template.id : library.defaultId === template.id ? null : library.defaultId, templates: library.templates.some(t => t.id === template.id) ? library.templates.map(t => t.id === template.id ? template : t) : [...library.templates, template] });
}
export function removeTemplate(library: TemplateLibrary, id: string) { return parseTemplateLibrary({ ...library, defaultId: library.defaultId === id ? null : library.defaultId, templates: library.templates.filter(t => t.id !== id) }); }
export function duplicateTemplate(library: TemplateLibrary, source: NuitkaTemplate, copySuffix = '副本'): NuitkaTemplate {
  let name = source.name + ' ' + copySuffix, n = 2; while (library.templates.some(t => t.name === name)) name = source.name + ' ' + copySuffix + ' ' + n++;
  return { id: templateId(), name: name.slice(0,80), values: structuredClone(source.values) };
}
export function importTemplates(library: TemplateLibrary, input: unknown, copySuffix = '副本'): TemplateLibrary {
  if(input===null||input===undefined)throw new Error('请选择有效的 Nuitka 参数模板 JSON 文件. ');
  const incoming = parseTemplateLibrary(input);
  const next = structuredClone(library);
  for (const template of incoming.templates) { const copy = { ...structuredClone(template), id: templateId() }; if (next.templates.some(t => t.name === copy.name)) copy.name = duplicateTemplate(next, copy, copySuffix).name; next.templates.push(copy); }
  return parseTemplateLibrary(next);
}
/** Detect stale edits and preserve templates added in another plugin window. */
export function mergeTemplateEdits(base: TemplateLibrary, desired: TemplateLibrary, fresh: TemplateLibrary): TemplateLibrary {
  const result = structuredClone(fresh), ids = new Set([...base.templates, ...desired.templates].map(t => t.id));
  for (const id of ids) {
    const before = base.templates.find(t => t.id === id), after = desired.templates.find(t => t.id === id), actual = fresh.templates.find(t => t.id === id);
    if (fingerprint(before) === fingerprint(after)) continue;
    if (fingerprint(before) !== fingerprint(actual)) throw new Error('模板已在其他窗口中修改, 请刷新模板后重试. ');
    if(!after)result.templates=result.templates.filter(t=>t.id!==id);
    else if(actual)result.templates=result.templates.map(t=>t.id===id?structuredClone(after):t);
    else result.templates.push(structuredClone(after));
  }
  if (base.defaultId !== desired.defaultId) { if (base.defaultId !== fresh.defaultId) throw new Error('默认模板已在其他窗口中修改, 请刷新后重试. '); result.defaultId = desired.defaultId; }
  return parseTemplateLibrary(result);
}
export function initialTemplateConfig(platform: NuitkaConfig['platform'], library: TemplateLibrary, draft?: unknown) {
  if (isNuitkaDraft(draft)) return structuredClone(draft);
  const base = newNuitkaConfig(platform), selected = library.templates.find(t => t.id === library.defaultId);
  return selected ? applyTemplate(base, selected) : base;
}
