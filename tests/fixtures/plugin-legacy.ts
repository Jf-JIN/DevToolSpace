import type { PluginPackage, PluginPermission } from '../../src/plugin-sdk/types.ts';
const permissions = (...names: PluginPermission[]) => names.map(name => ({ name, reason: '' }));
const contributes = (area: Partial<PluginPackage['manifest']['contributes']>) => ({ navigation: [], project: [], toolbar: [], step: [], ...area });
import { CORE_PERMISSIONS } from '../../src/plugin-sdk/permissions.ts';
import { parsePluginPackage as parse } from '../../src/plugin-sdk/package.ts';
const parsePluginPackage = (value: unknown) => parse(value, Object.keys(CORE_PERMISSIONS));
/** Old command-only manifests are imported as sandboxed UI, with explicit grants. */
export function legacyPackage(value: { id?: string; name: string; version: string; author?: string; description?: string; kind: string; command?: string }): PluginPackage {
  if (!value || typeof value.name !== 'string' || !value.name.trim() || typeof value.version !== 'string' || !['pyinstaller', 'command'].includes(value.kind) || (value.id !== undefined && typeof value.id !== 'string')) throw new Error('旧版插件需要名称、版本与有效的 kind. ');
  if (value.kind === 'command' && (typeof value.command !== 'string' || !value.command.trim())) throw new Error('命令插件需要填写 command. ');
  const pyinstaller = value.kind === 'pyinstaller';
  return parsePluginPackage({ schemaVersion: 1, manifest: { id: `legacy.${(value.id ?? value.name).replace(/[^a-zA-Z0-9._-]/g, '_')}`, name: value.name, version: /^\d+\.\d+\.\d+$/.test(value.version) ? value.version : '1.0.0', apiVersion: 1,
    author: value.author ?? '', description: value.description ?? '', permissions: permissions('ui.window', 'workspace.read', 'workspace.write'), contributes: contributes({}) }, views: [{ id: 'main', title: value.name,
    html: `<div class="panel">${pyinstaller ? '<div class="fields"><label>Python 入口<input id="entry" value="./main.py" /></label><label>程序名称<input id="name" value="MyApp" /></label></div><div class="actions"><label><input id="onefile" type="checkbox" checked />单文件</label><label><input id="windowed" type="checkbox" />隐藏控制台</label></div><label>图标路径<input id="icon" /></label>' : ''}<label>命令<textarea id="command" rows="5"></textarea></label><div class="fields"><label>项目<select id="project"></select></label><label>流程<select id="flow"></select></label></div><div class="actions">${pyinstaller ? '<button id="generate">生成命令</button>' : ''}<button id="add">添加为步骤</button></div><pre id="output"></pre></div>`, css: '', js: `
const sdk = window.devtoolspace, el = id => document.getElementById(id); const projects = await sdk.workspace.listProjects();
el('project').replaceChildren(...projects.map(p => new Option(p.name, p.id)));
function flows() { const p = projects.find(p => p.id === el('project').value); el('flow').replaceChildren(...(p?.flows || []).map(f => new Option(f.name, f.id))); } el('project').onchange = flows; flows();
el('command').value = ${JSON.stringify(value.command ?? '')};
${pyinstaller ? `el('generate').onclick = () => { const quote = value => "'" + value.replace(/'/g, "''") + "'"; el('command').value = ['pyinstaller', el('onefile').checked ? '--onefile' : '--onedir', el('windowed').checked ? '--windowed' : '--console', '--name', quote(el('name').value), el('icon').value.trim() ? '--icon ' + quote(el('icon').value.trim()) : '', quote(el('entry').value)].filter(Boolean).join(' '); }; el('generate').click();` : ''}
el('add').onclick = async () => { el('add').disabled = true; try { const result = await sdk.workspace.appendCommand({ projectId: el('project').value, flowId: el('flow').value, name: ${JSON.stringify(value.name + ' 命令')}, command: el('command').value }); el('output').textContent = '已添加步骤 ' + result.stepId; } catch(error) { el('output').textContent = error.message; } finally { el('add').disabled = false; } };
` }] });
}
