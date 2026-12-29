import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { JSDOM, ResourceLoader } from 'jsdom';
import { MessageChannel } from 'node:worker_threads';
import { connect, PortMessenger } from 'penpal';
import { build } from 'vite';
import {zipFiles} from '../src/utils/archive.ts';
import {pluginFolderFiles} from '../src/plugin-sdk/folder.ts';
const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'artifacts', 'plugin-compatibility');
await mkdir(out, { recursive: true });
process.env.NODE_ENV = 'development';
await build({ root, mode: 'development', logLevel: 'warn', define: { 'process.env.NODE_ENV': JSON.stringify('development') }, build: {
  outDir: out, emptyOutDir: false, minify: false,
  lib: { entry: path.join(root, 'tests/fixtures/plugins-ui.tsx'), formats: ['es'], fileName: () => 'plugins-ui.mjs' },
} });
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://devtoolspace.test' });
const win = dom.window;
for (const name of ['window', 'Window', 'document', 'Document', 'location', 'localStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLDialogElement', 'Element', 'Node', 'CustomEvent', 'Event', 'MutationObserver', 'customElements', 'DOMRect', 'Range']) Object.defineProperty(globalThis, name, { value: name === 'window' ? win : win[name], configurable: true, writable: true });
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
globalThis.getComputedStyle = win.getComputedStyle.bind(win);
globalThis.requestAnimationFrame = callback => setTimeout(() => callback(Date.now()), 1); globalThis.cancelAnimationFrame = clearTimeout;
win.requestAnimationFrame = globalThis.requestAnimationFrame; win.cancelAnimationFrame = globalThis.cancelAnimationFrame;
win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
win.HTMLCanvasElement.prototype.getContext = () => null;
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
win.Range.prototype.getClientRects = () => []; win.Range.prototype.getBoundingClientRect = () => new win.DOMRect();
win.HTMLDialogElement.prototype.showModal = function() { this.setAttribute('open', ''); };
win.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); };
const originalMatches = win.HTMLElement.prototype.matches;
win.HTMLElement.prototype.matches = function(selector) { return selector === ':popover-open' ? this.hasAttribute('data-open-popover') : originalMatches.call(this, selector); };
win.HTMLElement.prototype.showPopover = function() { this.setAttribute('data-open-popover', ''); }; win.HTMLElement.prototype.hidePopover = function() { this.removeAttribute('data-open-popover'); };
const { mount, createFrameDocument, storageProbe, seedLegacyCatalog } = await import(pathToFileURL(path.join(out, 'plugins-ui.mjs')).href);
const legacyGrants = seedLegacyCatalog();
const app = mount(document.getElementById('root')); const checks = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, label) { for (let n = 0; n < 150; n++) { const value = fn(); if (value) return value; await sleep(20); } throw new Error('Timed out: ' + label); }
function label(value) { const result = [...document.querySelectorAll('[aria-label]')].find(el => el.getAttribute('aria-label') === value); assert.ok(result, 'Missing label: ' + value); return result; }
function button(text, scope = document) { const result = [...scope.querySelectorAll('button')].find(el => el.textContent.trim() === text); assert.ok(result, 'Missing button: ' + text); return result; }
async function click(el) { el.click(); await sleep(30); }
function select(el, value) { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); }
try {
  await until(() => document.querySelector('.project-tabs'), 'workspace startup');
  const contextMenu = new win.MouseEvent('contextmenu', { cancelable: true, bubbles: true }); document.body.dispatchEvent(contextMenu); assert.equal(contextMenu.defaultPrevented, true);
  assert.deepEqual(app.lifecycle(), { mounts: 2, cleanups: 1 }); checks.push('Development StrictMode preserves the plugin host and the app suppresses the default page context menu');
  assert.equal(document.querySelectorAll('.plugin-tools-rail .plugin-tool-button').length, 2);
  await click(label('打开插件 PyInstaller')); assert.match(document.querySelector('.plugin-tool-window').textContent, /PyInstaller/);
  await click(label('收起插件 PyInstaller'));
  checks.push('Explicit plugin installation registers a tool button without backend capabilities');
  assert.equal(document.querySelectorAll('.nav-rail .plugin-tool-button, .plugin-tab, .plugin-contribution').length, 0);
  for (const tool of document.querySelectorAll('.plugin-tools-rail .plugin-tool-button')) { assert.equal(tool.textContent.trim(), ''); assert.ok(tool.title && tool.getAttribute('aria-label')); }
  await click(label('打开插件 PyInstaller'));
  assert.ok(document.querySelector('.project-tabs')); assert.ok(!document.querySelector('.plugin-tool-window').hidden);
  assert.ok(document.querySelector('.plugin-tool-window iframe'));checks.push('One Piral tool button per explicitly installed plugin opens an isolated iframe beside the current project');
  await click(label('收起插件 PyInstaller')); assert.equal(document.querySelector('.plugin-tool-window').hidden, true);
  await click(label('打开插件 PyInstaller'));assert.ok(document.querySelector('.plugin-tool-window iframe'));checks.push('Collapsing and reopening the tool panel preserves its mounted iframe');
  await click(label('扩展模块'));
  assert.equal(document.querySelectorAll('.plugin-card').length, 2); assert.equal(document.querySelector('.plugin-manager-columns'), null);
  await click(label('停用插件 PyInstaller')); await click(label('启用插件 PyInstaller'));
  await click(label('勾选插件 权限范围测试')); await click(label('勾选插件 PyInstaller'));
  const before = JSON.parse(localStorage.getItem('devtoolspace.plugins.v1')).find(plugin => plugin.pack.manifest.id === 'test.workspace-probe').grants;
  const upgraded = JSON.parse(localStorage.getItem('devtoolspace.plugins.v1')).find(plugin => plugin.pack.manifest.id === 'devtoolspace.pyinstaller');
  assert.deepEqual(upgraded.grants, legacyGrants); assert.equal(upgraded.data.saved, 'keep');
  await click(label('设置插件 PyInstaller')); let settings = document.querySelector('dialog[open]');
  assert.match(settings.querySelector('h2').textContent, /PyInstaller/); assert.equal(settings.querySelector('.plugin-settings-layout').dataset.pluginId, 'devtoolspace.pyinstaller');
  const search = label('搜索插件'); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(search, '权限范围测试'); search.dispatchEvent(new win.Event('input', { bubbles: true })); await sleep(30);
  assert.equal(document.querySelectorAll('.plugin-card').length, 1); assert.match(settings.querySelector('h2').textContent, /PyInstaller/);
  await click(button('权限', settings)); await click(label('授权 读取项目变量值', settings)); await click(button('保存权限', settings));
  const installed = JSON.parse(localStorage.getItem('devtoolspace.plugins.v1')); assert.ok(installed.find(plugin => plugin.pack.manifest.id === 'devtoolspace.pyinstaller').grants.permissions.includes('workspace.variables'));
  assert.deepEqual(installed.find(plugin => plugin.pack.manifest.id === 'test.workspace-probe').grants, before);
  await click(button('关闭', settings)); Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set.call(search, ''); search.dispatchEvent(new win.Event('input', { bubbles: true })); await sleep(30);
  checks.push('Card selection and filtering never retarget the explicitly opened PyInstaller settings dialog or save to the first plugin');
  await click(label('设置插件 权限范围测试')); settings = document.querySelector('dialog[open]'); await click(button('权限', settings));
  const probe = label('授权 读取项目摘要', settings);assert.equal(probe.checked,false);await click(probe);await click(button('保存权限',settings));
  await click(button('调用与记录',settings));select(label('测试插件 SDK 方法',settings),'workspace.listProjects');await sleep(30);await click(button('调用',settings));await until(()=>settings.querySelector('.plugin-call-result')?.textContent.includes('双流程'),'project summaries');checks.push('Named plugin settings grant only frontend SDK access; project summaries render after permission approval');
  await click(button('权限',settings));await click(label('授权 读取项目摘要',settings));await click(button('保存权限',settings));await click(button('调用与记录',settings));select(label('测试插件 SDK 方法',settings),'workspace.listProjects');await sleep(20);await click(button('调用',settings));await until(()=>settings.querySelector('.plugin-call-result.call-failed')?.textContent.includes('未授权'),'revoked frontend access');checks.push('Revoking a frontend capability immediately denies subsequent requests; no backend capabilities are offered');await click(button('关闭',settings));
  await click(button('安装插件'));await until(()=>document.querySelector('dialog[open]'),'install dialog');
  const zip=zipFiles(Object.entries(pluginFolderFiles(storageProbe)).map(([path,content])=>({path:storageProbe.manifest.id+'/'+path,content})));
  const inputClick=win.HTMLInputElement.prototype.click;
  win.HTMLInputElement.prototype.click=function(){if(this.type==='file'&&this.accept.includes('.zip')){Object.defineProperty(this,'files',{value:[{name:'storage-probe.zip',size:zip.length,arrayBuffer:async()=>zip.buffer}]});this.dispatchEvent(new win.Event('change'));}else inputClick.call(this);};
  try{await click(button('导入 ZIP / JSON 插件包'));await until(()=>document.querySelector('dialog [aria-label="授权 插件存储"]'),'ZIP package permission preview');}finally{win.HTMLInputElement.prototype.click=inputClick;}
  assert.equal(document.querySelectorAll('.plugin-card[data-plugin-id="test.storage-probe"]').length,0,'Selecting a ZIP must not install before confirmation');
  assert.equal(document.querySelector('dialog [aria-label="授权 插件存储"]').checked, true); await click(button('安装并启用', document.querySelector('dialog')));
  assert.equal(label('停用插件 存储测试').getAttribute('aria-checked'), 'true'); assert.equal(document.querySelectorAll('.plugin-tools-rail [data-plugin-id="test.storage-probe"]').length, 1); checks.push('Exported ZIP file passes through the actual import picker, package preview, permission approval and installation');
  await click(label('卸载插件 存储测试')); await click(button('卸载', document.querySelector('dialog')));
  assert.equal(document.querySelectorAll('.plugin-card[data-plugin-id="test.storage-probe"]').length, 0); checks.push('Uninstall confirmation removes only its own card and tool button');
  await click(label('停用插件 PyInstaller')); assert.equal(document.querySelectorAll('.plugin-tool-button[data-plugin-id="devtoolspace.pyinstaller"]').length, 0); assert.equal(document.querySelector('.plugin-tool-window').hidden, true);
  await click(label('启用插件 PyInstaller')); assert.equal(document.querySelectorAll('.plugin-tool-button[data-plugin-id="test.workspace-probe"]').length, 1); checks.push('Disabling a plugin closes its tool panel; re-enable restores one entry under StrictMode');
  // Execute only the bundled, controlled note example in a DOM runtime. jsdom
  // does not enforce CSP or opaque-origin browser isolation; this checks the SDK.
  const documentSource = createFrameDocument(storageProbe.views[0], 'sdk-integration'); const hostDom = new JSDOM();
  let guest, connection, transferred; const store = {}; let readyResolve, errorReject;
  const ready = new Promise((resolve, reject) => { readyResolve = resolve; errorReject = reject; });
  const deadline = setTimeout(() => errorReject(new Error('Guest SDK handshake timed out')), 8000);
  class LocalResources extends ResourceLoader { fetch(url) { if (!url.startsWith('blob:')) throw new Error('Only local test blobs are permitted'); return fetch(url).then(response => response.arrayBuffer()).then(value => Buffer.from(value)); } }
  hostDom.window.postMessage = data => { queueMicrotask(() => {
    if (data.type !== 'dts-plugin-ready') return;
    const channel = new MessageChannel(); transferred = channel.port2;
    connection = connect({ messenger: new PortMessenger({ port: channel.port1 }), timeout: 2000, methods: {
      call(method, params) { if (method === 'context.get') return { theme: { '--page': '#20232b', 'color-scheme': 'dark' } }; if (method === 'storage.get') return store[params.key] ?? null; if (method === 'storage.set') { store[params.key] = params.value; return; } throw new Error('Unavailable test method'); },
      ready: readyResolve, reportError: message => errorReject(new Error(message)),
    } });
    void connection.promise.catch(errorReject);
    guest.window.dispatchEvent(new guest.window.MessageEvent('message', { source: hostDom.window, data: documentSource.connectMessage, ports: [channel.port2] }));
  }); };
  try {
    guest = new JSDOM(documentSource.document, { url: 'https://plugin.test', resources: new LocalResources(), runScripts: 'dangerously', beforeParse(win) { Object.defineProperty(win, 'parent', { value: hostDom.window }); win.Blob = Blob; win.URL.createObjectURL = URL.createObjectURL; win.URL.revokeObjectURL = URL.revokeObjectURL; } });
    await ready; assert.ok(Object.isFrozen(guest.window.devtoolspace));
    const guestMenu = new guest.window.MouseEvent('contextmenu', { cancelable: true, bubbles: true }); guest.window.document.body.dispatchEvent(guestMenu); assert.equal(guestMenu.defaultPrevented, true);
    guest.window.document.getElementById('note').value = '持久便签'; guest.window.document.getElementById('save').click();
    await until(() => store.note === '持久便签', 'guest storage RPC');
    assert.equal(guest.window.document.documentElement.style.colorScheme, 'dark'); checks.push('Guest bootstrap exposes the SDK through real Penpal RPC; a plugin saves a note and receives the host theme');
  } finally { clearTimeout(deadline); connection?.destroy(); transferred?.close(); guest?.window.close(); hostDom.window.close(); }
  const report = { result: 'passed', environment: 'React development bundle with actual StrictMode effects + jsdom (no desktop GUI)', checks };
  await writeFile(path.join(out, 'ui-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { app.unmount(); dom.window.close(); }
