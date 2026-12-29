import { browserPath } from './browser-path.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { processTauriAsset } from './tauri-asset-csp.mjs';
import {zipFiles} from '../src/utils/archive.ts';
import {pluginFolderFiles} from '../src/plugin-sdk/folder.ts';
await import('../scripts/build-plugin-runtime.mjs');
import { build, createServer as createViteServer } from 'vite';
const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'artifacts/plugin-browser');
await mkdir(out, { recursive: true });
await writeFile(path.join(out,'report.json'),JSON.stringify({result:'running'}));
const browser = browserPath();
await build({ root, logLevel: 'warn', define: { 'process.env.NODE_ENV': JSON.stringify('production') }, build: { outDir: out, emptyOutDir: false, minify: false,
  lib: { entry: path.join(root, 'tests/fixtures/plugin-browser.tsx'), name: 'PluginBrowserTest', formats: ['iife'], fileName: () => 'host.js' },
} });
const { app: { security: configuredSecurity } } = JSON.parse(await readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
// Set only in the negative-control run: verify that the former defaults fail.
const security = process.env.DTS_TEST_CSP_DEFAULTS === '1' ? { ...configuredSecurity, dangerousDisableAssetCspModification: false } : configuredSecurity;
const { csp } = security;
const html = '<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '"><style>body{margin:0}.plugin-frame-container{height:80vh}.plugin-frame{width:100%;height:100%;border:0}</style></head><body><div id="root"></div><script src="host.js"></script></body></html>';
const packaged = processTauriAsset(html, security);
const file = path.join(out, 'index.html'); await writeFile(file, packaged.html.replace('content="' + csp + '"', 'content="' + packaged.csp + '"'));
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const dist = path.resolve(root, 'dist'); let target;
  if (['/index.html', '/host.js'].includes(pathname)) target = path.join(out, pathname.slice(1));
  else if (pathname === '/app.html') target = path.join(dist, 'index.html');
  else if (pathname.startsWith('/assets/') && path.resolve(dist, '.' + pathname).startsWith(dist + path.sep)) target = path.resolve(dist, '.' + pathname);
  if (!target || !existsSync(target)) { res.writeHead(404); res.end(); return; }
  const contents = await readFile(target), asset = pathname.endsWith('.html') ? processTauriAsset(pathname === '/index.html' ? html : contents.toString('utf8'), security) : null;
  res.setHeader('Content-Security-Policy', asset?.csp ?? csp); res.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript;charset=utf-8' : 'text/html;charset=utf-8');
  if (pathname.endsWith('.css')) res.setHeader('Content-Type', 'text/css;charset=utf-8');
  res.end(asset?.html ?? contents);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const url = `http://127.0.0.1:${server.address().port}/index.html`;
const profile = await mkdtemp(path.join(tmpdir(), 'dts-plugin-browser-'));
const processHandle = spawn(browser, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--enable-logging=stderr', '--user-data-dir=' + profile, '--remote-debugging-port=0', url], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '', socket, sequence = 0, send, devServer; const pending = new Map(); processHandle.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-100000); });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
try {
  let port;
  for (let i = 0; i < 100; i++) { const details = await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8').catch(() => ''); if (details) { port = details.split('\n')[0]; break; } await sleep(50); }
  if (!port) throw new Error('The isolated browser did not expose a test connection: ' + stderr.slice(-2000));
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const page = targets.find(target => target.type === 'page' && target.url === url);
  if (!page) throw new Error('The generated test page was not loaded.');
  socket = new WebSocket(page.webSocketDebuggerUrl); socket.onmessage = event => { const data = JSON.parse(event.data); const request = pending.get(data.id); if (request) { pending.delete(data.id); if (data.error) request.reject(new Error(data.error.message)); else request.resolve(data.result); } };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++sequence; const timer = setTimeout(() => { pending.delete(id); reject(new Error('Browser command timed out: ' + method)); }, method === 'Page.navigate' ? 30000 : 5000); pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } }); socket.send(JSON.stringify({ id, method, params, sessionId })); });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 920, deviceScaleFactor: 1, mobile: false });
  const checks = [];
  for (const [name, destination, expected] of [['PyInstaller under release CSP', url, 'ready'], ['PyInstaller in standalone file', pathToFileURL(file).href, 'ready'], ['Nuitka under release CSP', url+'?plugin=nuitka', 'ready'], ['Nuitka in standalone file', pathToFileURL(file).href+'?plugin=nuitka', 'ready'], ['Crypto Tools workers under release CSP', url+'?plugin=crypto-tools', 'ready'], ['Crypto Tools workers in standalone file', pathToFileURL(file).href+'?plugin=crypto-tools', 'ready'], ['Storage RPC fixture', url + '?plugin=storage-probe', 'ready'], ['Syntax failure is visible', url + '?plugin=broken', 'error']]) {
    await send('Page.navigate', { url: destination }); let report;
    for (let i = 0; i < 400; i++) {
      const { result } = await send('Runtime.evaluate', { expression: 'document.querySelector("#result")?.textContent', returnByValue: true });
      if (result.value) { report = JSON.parse(result.value); if (report.state === 'error' || (report.state === 'ready' && report.checks && report.ticks >= 5)) break; } await sleep(50);
    }
    const { result: dom } = await send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true }); await writeFile(path.join(out, name.replace(/ /g, '-') + '.html'), dom.value);
    assert.equal(report?.state, expected, report?.message); assert.equal(report.hostContextMenu, true);
    if (expected === 'ready') { assert.equal(report.readyCount, 1, 'Host rerenders must not reload the frame'); assert.equal(report.checks.styled, true, 'Plugin CSS must apply after Tauri release asset processing'); assert.deepEqual(report.checks, { contextMenu: true, isolated: true, interactive: true, styled: true }); }
    else { assert.ok(report.message); assert.ok(!report.message.includes('超时'), 'Syntax failures must be reported immediately'); }
    checks.push({ name, ...report });
  }
  if (existsSync(path.join(root, 'dist/index.html'))) {
    const installed=[];
    for(const name of ['pyinstaller']){const pack=JSON.parse(await readFile(path.join(root,'plugins',name,'plugin.generated.json'),'utf8'));installed.push({pack,enabled:true,source:'local',grants:{permissions:pack.manifest.permissions.map(p=>p.name),projects:'*',readPaths:[]},installedAt:new Date().toISOString(),data:{}});}
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.pathname==='/app.html'&&!localStorage.getItem('dts-test-installed')){localStorage.setItem('devtoolspace.onboarding.v1',JSON.stringify({version:1,status:'completed'}));localStorage.setItem('devtoolspace.plugins.v1',${JSON.stringify(JSON.stringify(installed))});localStorage.setItem('dts-test-installed','1');}`});
    await send('Page.navigate', { url: url.replace('/index.html', '/app.html') });
    const until = async (expression, sessionId, contextId) => { for (let i = 0; i < 300; i++) { const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, contextId }, sessionId); assert.ok(!exceptionDetails, JSON.stringify(exceptionDetails)); if (result.value) return result.value; await sleep(50); } throw new Error('Production app state did not appear: ' + expression); };
    const click = selector => send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)}).click()`, userGesture: true });
    const nav = '.plugin-tools-rail .plugin-tool-button[data-plugin-id="devtoolspace.pyinstaller"]';
    await until(`Boolean(document.querySelector(${JSON.stringify(nav)}))`);
    await click('[aria-label="打开交互模拟器"]');
    await until('Boolean(document.querySelector("dialog[open] .outcome-options"))');
    await send('Runtime.evaluate',{expression:'[...document.querySelectorAll(".outcome-options button")].find(button=>button.querySelector("strong")?.textContent==="成功").click()',userGesture:true});
    await send('Runtime.evaluate',{expression:'(()=>{const el=document.querySelector("select[aria-label=模拟请求速度]");el.value="instant";el.dispatchEvent(new Event("change",{bubbles:true}))})()',userGesture:true});
    await click('dialog[open] [aria-label="关闭对话框"]');
    await until('Boolean(document.querySelector("[aria-label=超时秒数]"))');
    const {result: originalTimeout} = await send('Runtime.evaluate',{expression:'document.querySelector("[aria-label=超时秒数]").value',returnByValue:true});
    const {result: originalEnabled} = await send('Runtime.evaluate',{expression:'document.querySelector("[aria-label=启用步骤超时]").checked',returnByValue:true});
    if(!originalEnabled.value)await click('[aria-label="启用步骤超时"]');
    await send('Runtime.evaluate', {expression:'(()=>{const el=document.querySelector("[aria-label=超时秒数]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"86400");el.dispatchEvent(new Event("input",{bubbles:true}))})()',userGesture:true});
    for (const width of [1024,1440]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:920,deviceScaleFactor:1,mobile:false});await sleep(100);
      const {result}=await send('Runtime.evaluate',{expression:'(()=>{const el=document.querySelector("[aria-label=超时秒数]"),s=getComputedStyle(el),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");ctx.font=s.fontSize+" "+s.fontFamily;return {value:el.value,available:el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),required:ctx.measureText(el.value).width+20,overflow:el.closest(".timeout-control").scrollWidth>el.closest(".timeout-control").clientWidth}})()',returnByValue:true});
      assert.equal(result.value.value,'86400');assert.ok(result.value.available>=result.value.required,JSON.stringify(result.value));assert.equal(result.value.overflow,false);
      if(width===1024){const {data}=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'timeout-1024.png'),Buffer.from(data,'base64'));}
    }
    checks.push({name:'The full 86400 timeout and its enabling checkbox fit at 1024px and 1440px widths',state:'ready'});
    await send('Runtime.evaluate',{expression:`(()=>{const el=document.querySelector('[aria-label="超时秒数"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(originalTimeout.value)});el.dispatchEvent(new Event('input',{bubbles:true}))})()`,userGesture:true});
    if(!originalEnabled.value)await click('[aria-label="启用步骤超时"]');
    await click('.nav-rail [aria-label="设置"]');
    await until('Boolean(document.querySelector("#active-theme"))');
    await click('.select-control:has(#active-theme) [role="combobox"]');
    await until('Boolean(document.querySelector(".picker-menu:popover-open"))');
    await send('Runtime.evaluate', { expression: '[...document.querySelectorAll(".picker-menu [role=option]")].find(button=>button.textContent.trim()==="夜间").click()', userGesture: true });
    await until('getComputedStyle(document.documentElement).getPropertyValue("--surface").trim()==="#292d37"');
    await click('.nav-rail [aria-label="项目与流程"]');
    await until('Boolean(document.querySelector("[role=combobox][aria-label=当前项目环境]"))');
    await click('[role="combobox"][aria-label="当前项目环境"]');
    await until('Boolean(document.querySelector(".picker-menu:popover-open"))');
    const { result: darkMenu } = await send('Runtime.evaluate', { expression: '(()=>{const popup=document.querySelector(".picker-menu:popover-open"),style=getComputedStyle(popup);return{background:style.backgroundColor,text:style.color,options:popup.querySelectorAll("[role=option]").length}})()', returnByValue: true });
    assert.deepEqual(darkMenu.value, { background: 'rgb(41, 45, 55)', text: 'rgb(224, 229, 237)', options: 3 });
    await click('[role="combobox"][aria-label="当前项目环境"]');
    checks.push({ name: 'Theme and project environment use the same accessible dark popup with readable option colors', state: 'ready' });
    await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(nav)}).click()`, userGesture: true });
    await until('Boolean(document.querySelector(".plugin-tool-page:not([hidden]) .frame-ready"))');
    const { targetInfos: frameTargets } = await send('Target.getTargets'); const isolatedFrames = frameTargets.filter(target => target.type === 'iframe');
    let toolSession, toolContext;
    if (isolatedFrames.length) {
      assert.equal(isolatedFrames.length, 1); ({ sessionId: toolSession } = await send('Target.attachToTarget', { targetId: isolatedFrames[0].targetId, flatten: true }));
      await until('Boolean(document.querySelector(".pyinstaller-app")?.getBoundingClientRect().height)', toolSession);
    } else {
      const { frameTree } = await send('Page.getFrameTree'); const toolFrame = frameTree.childFrames?.[0]; assert.ok(toolFrame);
      const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: toolFrame.frame.id, worldName: 'plugin-layout-check' });
      toolContext = executionContextId;
      await until('Boolean(document.querySelector(".pyinstaller-app")?.getBoundingClientRect().height)', undefined, executionContextId);
    }
    const { result: layout } = await send('Runtime.evaluate', { expression: '({left:document.querySelectorAll(".nav-rail .plugin-tool-button").length,right:document.querySelectorAll(".plugin-tools-rail .plugin-tool-button").length,project:!!document.querySelector(".project-tabs"),panels:document.querySelectorAll(".plugin-tool-page:not([hidden])").length})', returnByValue: true });
    assert.deepEqual(layout.value, { left: 0, right: 1, project: true, panels: 1 });
    const { result: editorStyle } = await send('Runtime.evaluate', { expression: '({editor:getComputedStyle(document.querySelector(".cm-editor")).display,gutters:getComputedStyle(document.querySelector(".cm-gutters")).display,text:getComputedStyle(document.querySelector(".cm-editor")).color})', returnByValue: true });
    assert.deepEqual(editorStyle.value, { editor: 'flex', gutters: 'flex', text: 'rgb(212, 212, 212)' }, 'CodeMirror runtime styles must apply in the packaged app');
    const { result: tools } = await send('Runtime.evaluate', { expression: '[...document.querySelectorAll(".plugin-tool-button")].every(button=>button.textContent.trim()===""&&button.title&&button.getAttribute("aria-label"))', returnByValue: true }); assert.equal(tools.value, true);
    const guest = async expression => {
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true, contextId: toolContext }, toolSession);
      assert.ok(!exceptionDetails, JSON.stringify(exceptionDetails)); return result.value;
    };
    const guestLayout = await guest('({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,footer:document.querySelector(".pi-command-footer").getBoundingClientRect().bottom,height:innerHeight,root:getComputedStyle(document.querySelector(".pyinstaller-app")).display,toolbar:getComputedStyle(document.querySelector(".pi-toolbar")).display})');
    assert.equal(guestLayout.root, 'flex'); assert.equal(guestLayout.toolbar, 'flex');
    assert.equal(guestLayout.overflow, false); assert.ok(Math.abs(guestLayout.footer - guestLayout.height) < 2, 'Build actions remain visible at the bottom of the narrow plugin panel');
    await until('[...document.querySelectorAll("button")].some(button=>button.textContent.trim()==="参数模板"&&!button.disabled)',toolSession,toolContext);
    await guest('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="参数模板").click()');
    await until('Boolean(document.querySelector(\'[role="dialog"][aria-label="参数模板"]\'))', toolSession, toolContext);
    await guest('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="当前参数另存为模板").click()');
    await until('Boolean(document.querySelector(\'[role="dialog"][aria-label="保存为参数模板"]\'))', toolSession, toolContext);
    const templateBounds = await guest('(()=>{const modal=document.querySelector(\'[role="dialog"][aria-label="保存为参数模板"]\'),r=modal.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,name:!!modal.querySelector(\'[aria-label="模板名称"]\')}})()');
    assert.ok(templateBounds.name && templateBounds.left >= 0 && templateBounds.right <= templateBounds.width + 1 && templateBounds.bottom <= templateBounds.height + 1, JSON.stringify(templateBounds));
    assert.equal(templateBounds.overflow, false);
    const { data: templateImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'pyinstaller-templates.png'), Buffer.from(templateImage, 'base64'));
    await guest('document.querySelector(\'[aria-label="关闭弹窗"]\').click()');
    await guest('document.querySelector(\'[aria-label="关闭弹窗"]\').click()');
    checks.push({ name: 'Parameter template editor fits inside the narrow plugin panel under release CSP', state: 'ready' });
    await guest('document.querySelector("[role=combobox][aria-label=打包方式]").click()');
    await until('Boolean(document.querySelector(".picker-menu:popover-open"))', toolSession, toolContext);
    const pluginMenu = await guest('(()=>{const popup=document.querySelector(".picker-menu:popover-open"),style=getComputedStyle(popup);return{background:style.backgroundColor,text:style.color,options:popup.querySelectorAll("[role=option]").length}})()');
    assert.deepEqual(pluginMenu, { background: 'rgb(41, 45, 55)', text: 'rgb(224, 229, 237)', options: 2 });
    await guest('document.querySelector("[role=combobox][aria-label=打包方式]").click()');
    checks.push({ name: 'Isolated PyInstaller popup shares the host dark theme and styles under release CSP', state: 'ready' });
    const { result: panelBounds } = await send('Runtime.evaluate', { expression: '({right:document.querySelector(".plugin-tool-window").getBoundingClientRect().right,rail:document.querySelector(".plugin-tools-rail").getBoundingClientRect().left,top:document.querySelector(".plugin-tool-window").getBoundingClientRect().top,bar:document.querySelector(".topbar").getBoundingClientRect().bottom})', returnByValue: true });
    assert.ok(Math.abs(panelBounds.value.right - panelBounds.value.rail) < 2); assert.ok(Math.abs(panelBounds.value.top - panelBounds.value.bar) < 2);
    const { data: panelImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'right-plugin-panel.png'), Buffer.from(panelImage, 'base64'));
    const { result: menu } = await send('Runtime.evaluate', { expression: '(function(){const event=new MouseEvent("contextmenu",{cancelable:true,bubbles:true});document.body.dispatchEvent(event);return event.defaultPrevented})()', returnByValue: true }); assert.equal(menu.value, true);
    checks.push({ name: 'One button per plugin on the right opens a docked tool panel while retaining the current project', state: 'ready' });
    await guest('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="精细配置").click()');
    await until('Boolean(document.querySelector(".pi-option-tabs"))', toolSession, toolContext);
    const allOptions = new Set();
    for (let index = 0; index < 6; index++) {
      await guest(`document.querySelectorAll('.pi-option-tabs button')[${index}].click()`); await sleep(40);
      for (const key of await guest('[...document.querySelectorAll("[data-option]")].map(el=>el.dataset.option)')) allOptions.add(key);
    }
    assert.equal(allOptions.size, 51);
    await guest('document.querySelectorAll(".pi-option-tabs button")[3].click()'); await sleep(40);
    const { data: fineImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'pyinstaller-fine.png'), Buffer.from(fineImage, 'base64'));
    await guest('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="编辑版本").click()');
    await until(`Boolean(document.querySelector('[role="dialog"][aria-label="Windows 版本信息"]'))`, toolSession, toolContext);
    assert.ok(await guest(`Boolean(document.querySelector('[aria-label="文件版本"]')&&document.querySelector('[aria-label="版本语言表"]'))`));
    const { data: versionImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'pyinstaller-version-editor.png'), Buffer.from(versionImage, 'base64'));
    await guest(`document.querySelector('[aria-label="关闭弹窗"]').click()`);
    await guest('[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="快速配置").click()');
    checks.push({ name: 'Icon-only tool buttons, fixed narrow-panel build footer, all 51 CLI controls and multi-language version editor render under production CSP', state: 'ready' });
    await click('.plugin-tool-header [aria-label="在独立窗口打开插件"]');
    let child;
    for (let i = 0; i < 100; i++) { const { targetInfos } = await send('Target.getTargets'); child = targetInfos.find(target => target.type === 'page' && target.url.includes('pluginWindow=')); if (child) break; await sleep(50); }
    assert.ok(child, 'Independent window target missing'); const { sessionId } = await send('Target.attachToTarget', { targetId: child.targetId, flatten: true });
    await until('Boolean(document.querySelector(".plugin-window-shell .frame-ready"))', sessionId);
    const { result: childMenu } = await send('Runtime.evaluate', { expression: '(function(){const event=new MouseEvent("contextmenu",{cancelable:true,bubbles:true});document.body.dispatchEvent(event);return event.defaultPrevented})()', returnByValue: true }, sessionId); assert.equal(childMenu.value, true);
    checks.push({ name: 'Production app independent window loads the plugin through the main SDK host; page menu suppressed', state: 'ready' });
    await send('Target.closeTarget', { targetId: child.targetId });
    await guest('document.querySelector(\'[aria-label="PyInstaller 插件权限"]\').click()');
    await until('Boolean(document.querySelector(\'dialog[open] [data-plugin-id="devtoolspace.pyinstaller"]\'))');
    const { result: permissionTab } = await send('Runtime.evaluate', { expression: 'document.querySelector("dialog[open] .plugin-detail-tabs .active")?.textContent', returnByValue: true });
    assert.match(permissionTab.value, /权限/);
    checks.push({ name: 'The plugin permission button opens its own named host dialog through the isolated SDK', state: 'ready' });
    await send('Runtime.evaluate', { expression: '[...document.querySelectorAll("dialog[open] .modal-footer button")].find(button=>button.textContent.trim()==="关闭").click()', userGesture: true }); await click('[aria-label="收起插件面板"]');
    await until('document.querySelectorAll(".plugin-card").length === 1');
    const { data: cardsImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'plugin-manager-cards.png'), Buffer.from(cardsImage, 'base64'));
    await click('[aria-label="设置插件 PyInstaller"]');
    await until(`Boolean(document.querySelector(${JSON.stringify('dialog[open] [data-plugin-id="devtoolspace.pyinstaller"]')}))`);
    await until('document.querySelectorAll("dialog[open] .plugin-open-window").length === 0');
    const { result: editor } = await send('Runtime.evaluate', { expression: '({title:document.querySelector("dialog[open] h2").textContent,oldPane:!!document.querySelector(".plugin-manager-columns")})', returnByValue: true }); assert.match(editor.value.title, /PyInstaller/); assert.equal(editor.value.oldPane, false);
    const { data: settingsImage } = await send('Page.captureScreenshot', { format: 'png' }); await writeFile(path.join(out, 'plugin-settings-dialog.png'), Buffer.from(settingsImage, 'base64'));
    checks.push({ name: 'Card management opens the explicitly chosen plugin in a named modal without an implicit selection editor', state: 'ready' });
    await click('dialog[open] [aria-label="关闭对话框"]');
    await click('.nav-rail [aria-label="服务器"]');
    await until('Boolean(document.querySelector(".servers-page"))');
    await send('Runtime.evaluate', {expression:'[...document.querySelectorAll("button")].find(button=>button.textContent.trim()==="添加服务器").click()',userGesture:true});
    await until('Boolean(document.querySelector("dialog[open] .authentication-control"))');
    const pointerClick = async selector => {
      const {result}=await send('Runtime.evaluate',{expression:'(()=>{const el=document.querySelector('+JSON.stringify(selector)+');if(!el)return null;const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()',returnByValue:true});assert.ok(result.value,'Missing pointer target '+selector);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...result.value});await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...result.value});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...result.value});await sleep(60);
    };
    for (const [index,type,field] of [[1,'PrivateKeyFile','私钥文件'],[2,'Password','SSH 登录密码'],[3,'PasswordEnv','密码环境变量名称'],[0,'Agent','SSH Agent 使用方法']]) {
      await pointerClick('dialog[open] button[role="combobox"][aria-label="认证方式"]');
      await until('Boolean(document.querySelector(".picker-menu:popover-open"))');
      await pointerClick('.picker-menu:popover-open [data-index="'+index+'"]');
      const {result}=await send('Runtime.evaluate',{expression:`({type:document.querySelector('select[aria-label="认证方式"]').value,field:!!document.querySelector(${JSON.stringify(`[aria-label="${field}"]`)})})`,returnByValue:true});
      assert.deepEqual(result.value,{type,field:true},'Real pointer must switch SSH authentication inside the modal');
    }
    await pointerClick('dialog[open] [aria-label="关闭对话框"]');
    checks.push({name:'Real mouse input selects all four SSH authentication modes inside a native modal dialog',state:'ready'});

    // Install only Nuitka in this isolated test profile, never in the user's configuration.
    const nuitkaPack=JSON.parse(await readFile(path.join(root,'plugins/nuitka/plugin.generated.json'),'utf8'));
    const nuitkaRecord={pack:nuitkaPack,enabled:true,source:'local',grants:{permissions:nuitkaPack.manifest.permissions.map(p=>p.name),projects:'*',readPaths:[]},installedAt:new Date().toISOString(),data:{}};
    await send('Runtime.evaluate',{expression:`localStorage.setItem('devtoolspace.plugins.v1',${JSON.stringify(JSON.stringify([nuitkaRecord]))})`});
    await send('Page.reload');
    const nuitkaNav='.plugin-tools-rail [data-plugin-id="devtoolspace.nuitka"]';
    await until(`Boolean(document.querySelector(${JSON.stringify(nuitkaNav)}))`);
    await until(`Boolean(document.querySelector(${JSON.stringify(nuitkaNav+' .plugin-custom-icon')})?.naturalWidth)`);await click(nuitkaNav);
    await until('Boolean(document.querySelector(".plugin-tool-page:not([hidden]) .frame-ready"))');
    const {targetInfos:nuitkaTargets}=await send('Target.getTargets');const nuitkaFrame=nuitkaTargets.find(t=>t.type==='iframe');assert.ok(nuitkaFrame);
    const {sessionId:nuitkaSession}=await send('Target.attachToTarget',{targetId:nuitkaFrame.targetId,flatten:true});
    await until('Boolean(document.querySelector(".nuitka-app"))',nuitkaSession);
    const {result:nuitkaStyle}=await send('Runtime.evaluate',{expression:'({display:getComputedStyle(document.querySelector(".nuitka-app")).display,overflow:document.documentElement.scrollWidth>innerWidth})',returnByValue:true},nuitkaSession);
    assert.deepEqual(nuitkaStyle.value,{display:'flex',overflow:false});
    const {data:nuitkaImage}=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,'nuitka-panel.png'),Buffer.from(nuitkaImage,'base64'));
    await click('.plugin-tool-header [aria-label="在独立窗口打开插件"]');
    let nuitkaWindow;for(let i=0;i<100;i++){const {targetInfos}=await send('Target.getTargets');nuitkaWindow=targetInfos.find(t=>t.type==='page'&&t.url.includes('pluginWindow='));if(nuitkaWindow)break;await sleep(50);}assert.ok(nuitkaWindow,'Nuitka independent window missing');
    const {sessionId:nuitkaWindowSession}=await send('Target.attachToTarget',{targetId:nuitkaWindow.targetId,flatten:true});await until('Boolean(document.querySelector(".plugin-window-shell .frame-ready"))',nuitkaWindowSession);
    await send('Target.closeTarget',{targetId:nuitkaWindow.targetId});checks.push({name:'Nuitka installs independently, uses its SVG in the rail, renders in the docked panel and opens an independent window',state:'ready'});

    for (const name of ['crypto-tools','pyinstaller','nuitka']) {
      const pack=JSON.parse(await readFile(path.join(root,`plugins/${name}/plugin.generated.json`),'utf8'));
      const record={pack,enabled:true,source:'local',grants:{permissions:pack.manifest.permissions.map(p=>p.name),projects:'*',readPaths:[]},installedAt:new Date().toISOString(),data:{}};
      await send('Runtime.evaluate',{expression:`localStorage.setItem('devtoolspace.plugins.v1',${JSON.stringify(JSON.stringify([record]))});localStorage.setItem('devtoolspace.locale.v1','"zh-CN"')`});
      const crypto=name==='crypto-tools',selector=crypto?'section textarea':'.pi-python input';
      const value=crypto?'retained user input':'C:/Keep user input/python.exe';
      const ready=language=>crypto?`document.querySelector('h2')?.textContent===${JSON.stringify(language==='en'?'Crypto and data tools':'加密与数据工具')}`:`[...document.querySelectorAll('.pi-toolbar button')].some(b=>b.textContent.trim()===${JSON.stringify(language==='en'?'Quick configuration':'快速配置')})`;
      await send('Page.reload');const nav=`.plugin-tools-rail [data-plugin-id="${pack.manifest.id}"]`;await until(`Boolean(document.querySelector(${JSON.stringify(nav)}))`);await click(nav);await until('Boolean(document.querySelector(".plugin-tool-page .frame-ready"))');
      const {targetInfos:targets}=await send('Target.getTargets');const frame=targets.find(t=>t.type==='iframe');assert.ok(frame);const {sessionId:docked}=await send('Target.attachToTarget',{targetId:frame.targetId,flatten:true});
      const setRetained=`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(${crypto?'HTMLTextAreaElement':'HTMLInputElement'}.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));window.__localeRetained=true;window.__localeEvents=[];window.devtoolspace.i18n.onLocaleChange(locale=>window.__localeEvents.push({id:locale.id,at:Date.now()}));})()`;
      await until(ready('zh'),docked);await until(`Boolean(document.querySelector(${JSON.stringify(selector)}))`,docked);await sleep(150);await send('Runtime.evaluate',{expression:setRetained,userGesture:true},docked);
      const ensureEntry=async session=>{
        if(crypto)return;
        const entrySelector='input[aria-label="入口文件 1"],input[aria-label="入口文件"]';
        await send('Runtime.evaluate',{expression:`(()=>{if(!document.querySelector(${JSON.stringify(entrySelector)}))[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='＋ 添加入口文件')?.click();})()`,userGesture:true},session);
        await until(`Boolean(document.querySelector(${JSON.stringify(entrySelector)}))`,session);
        await send('Runtime.evaluate',{expression:`(()=>{const el=document.querySelector(${JSON.stringify(entrySelector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'retained-main.py');el.dispatchEvent(new Event('input',{bubbles:true}));})()`,userGesture:true},session);
        await until('document.querySelector(".pi-command")?.textContent.includes("retained-main.py")',session);
      };
      await ensureEntry(docked);
      const beforePopup=new Set(targets.filter(t=>t.type==='iframe').map(t=>t.targetId));await click('.plugin-tool-header [aria-label="在独立窗口打开插件"]');
      let popup;for(let i=0;i<100;i++){const {targetInfos}=await send('Target.getTargets');popup=targetInfos.find(t=>t.type==='page'&&t.url.includes('pluginWindow='));if(popup)break;await sleep(50);}assert.ok(popup);const {sessionId:popupHost}=await send('Target.attachToTarget',{targetId:popup.targetId,flatten:true});await until('Boolean(document.querySelector(".plugin-window-shell .frame-ready"))',popupHost);
      const {targetInfos:popupTargets}=await send('Target.getTargets');const popupFrame=popupTargets.find(t=>t.type==='iframe'&&!beforePopup.has(t.targetId));assert.ok(popupFrame);const {sessionId:independent}=await send('Target.attachToTarget',{targetId:popupFrame.targetId,flatten:true});await until(ready('zh'),independent);await sleep(150);await send('Runtime.evaluate',{expression:setRetained,userGesture:true},independent);
      await ensureEntry(independent);
      const commands=new Map();for(const session of [docked,independent]){await until(`document.querySelector(${JSON.stringify(selector)}).value===${JSON.stringify(value)}`,session);await sleep(50);const {result}=await send('Runtime.evaluate',{expression:'document.querySelector(".pi-command")?.textContent??""',returnByValue:true},session);commands.set(session,result.value);}
      await click('.nav-rail [aria-label="设置"]');await until('Boolean(document.querySelector(".language-setting-row select"))');const changedAt=Date.now();
      const changeLanguage=id=>send('Runtime.evaluate',{expression:`(()=>{const el=document.querySelector('.language-setting-row select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,${JSON.stringify(id)});el.dispatchEvent(new Event('change',{bubbles:true}));})()`,userGesture:true});
      await changeLanguage('en-US');
      for(const session of [docked,independent]){await until(ready('en'),session);const {result}=await send('Runtime.evaluate',{expression:`({retained:window.__localeRetained,input:document.querySelector(${JSON.stringify(selector)}).value,command:document.querySelector('.pi-command')?.textContent??'',events:window.__localeEvents})`,returnByValue:true},session);assert.equal(result.value.retained,true);assert.equal(result.value.input,value);assert.equal(result.value.command,commands.get(session),'Language switch must not alter generated commands');const event=result.value.events.find(e=>e.id==='en-US');assert.ok(event);assert.ok(event.at-changedAt<1500,'Locale update should be pushed immediately, rather than waiting for window polling');}
      await changeLanguage('zh-CN');await until(ready('zh'),independent);await send('Target.closeTarget',{targetId:popup.targetId});
      checks.push({name:`${name}: host language follows immediately in docked and independent views without reloading, losing input or changing commands`,state:'ready'});
    }

    // Exercise the real browser file-input path with the same folder ZIP exported by the app.
    const importPack=JSON.parse(await readFile(path.join(root,'plugins/crypto-tools/plugin.generated.json'),'utf8'));
    const importZip=path.join(out,'import-crypto-tools.zip');
    await writeFile(importZip,zipFiles(Object.entries(pluginFolderFiles(importPack)).map(([filename,content])=>({path:importPack.manifest.id+'/'+filename,content}))));
    await click('.nav-rail [aria-label="扩展模块"]');
    const clickText=text=>send('Runtime.evaluate',{expression:`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})?.click()`,userGesture:true});
    await until('[...document.querySelectorAll("button")].some(b=>b.textContent.trim()==="安装插件")');await clickText('安装插件');
    await until('Boolean(document.querySelector("dialog[open] .plugin-install-body"))');await send('Page.setInterceptFileChooserDialog',{enabled:true});
    await clickText('导入 ZIP / JSON 插件包');await until('Boolean(document.querySelector("input[type=file][accept*=zip]"))');
    const {root:documentRoot}=await send('DOM.getDocument');const {nodeId:fileNode}=await send('DOM.querySelector',{nodeId:documentRoot.nodeId,selector:'input[type=file][accept*=zip]'});
    assert.ok(fileNode);await send('DOM.setFileInputFiles',{nodeId:fileNode,files:[importZip]});
    await until('document.querySelector("dialog[open] .plugin-install-identity")?.textContent.includes("加密与数据工具")');
    const {result:beforeInstall}=await send('Runtime.evaluate',{expression:'Boolean(document.querySelector(\'.plugin-card[data-plugin-id="devtoolspace.crypto-tools"]\'))',returnByValue:true});assert.equal(beforeInstall.value,false);
    await clickText('安装并启用');await until('Boolean(document.querySelector(\'.plugin-card[data-plugin-id="devtoolspace.crypto-tools"]\'))');await send('Page.setInterceptFileChooserDialog',{enabled:false});
    checks.push({name:'Exported plugin ZIP imports through the real file picker under production CSP, previews permissions and installs only after confirmation',state:'ready'});

  }
  if (process.env.DTS_CHECK_DEV === '1') {
    const configRoot = process.env.DTS_CHECK_CONFIG;
    const cache = {'devtoolspace.onboarding.v1':JSON.stringify({version:1,status:'completed'})};
    if (configRoot) for (const [filename, key] of Object.entries({ 'workspace.json': 'devtoolspace.ui-simulator.workspace.v2', 'plugins.json': 'devtoolspace.plugins.v1', 'catalog.json': 'devtoolspace.ui-simulator.catalog.v1', 'themes.json': 'devtoolspace.themes.v1', 'sidebar.json': 'devtoolspace.sidebar.collapsed' })) {
      try { cache[key] = await readFile(path.join(configRoot, filename), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    process.env.NODE_ENV = 'development';
    devServer = await createViteServer({ root, cacheDir: path.join(root, 'artifacts/plugin-dev-browser/vite-cache'), server: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'warn' });
    await devServer.listen(); const address = devServer.httpServer.address();
    const workspace = cache['devtoolspace.ui-simulator.workspace.v2'] ? JSON.parse(cache['devtoolspace.ui-simulator.workspace.v2']) : { schema_version: 1, revision: 0, settings: { max_concurrent: 4, environments: [{ name: '开发环境', protected: false }] }, projects: [{ project_id: 'native-test', name: '原生接口测试', description: '', root_dir: '', environment: '开发环境', variables: {}, ssh_bindings: [], flows: [{ flow_id: 'native-flow', name: '流程', enable: true, depends_on: [], steps: [] }] }] };
    const nativeData = { paths: { mode: 'system', platform: 'windows', version: '0.1.0', configDir: 'C:/test/config', stateDir: 'C:/test/state', systemConfigDir: 'C:/test/config', systemStateDir: 'C:/test/state', executableDir: 'C:/test/bin' }, cache, backend: { workspace, data_dir: 'C:/test/config', shells: [], histories: [], warnings: [], active_run_id: null } };
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const data = ${JSON.stringify(nativeData)}, callbacks = new Map(); let serial = 0;
      window.__startupProbe = { ticks: 0, calls: {}, errors: [], writes: 0 }; setInterval(() => window.__startupProbe.ticks++, 25);
      window.addEventListener('error', event => window.__startupProbe.errors.push(event.message));
      window.addEventListener('unhandledrejection', event => window.__startupProbe.errors.push(String(event.reason)));
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback(callback) { const id = ++serial; callbacks.set(id, callback); return id; }, unregisterCallback(id) { callbacks.delete(id); },
        async invoke(command) { const probe = window.__startupProbe; probe.calls[command] = (probe.calls[command] || 0) + 1;
          if (command === 'storage_bootstrap') return data;
          if (command === 'backend_bootstrap') return data.backend;
          if (command === 'backend_busy') return false;
          if (command === 'backend_histories') return [];
          if (command === 'storage_write') { probe.writes++; return; }
          if (command === 'plugin:event|listen') return ++serial;
          if (command.startsWith('plugin:window|') || command.startsWith('plugin:event|')) return;
          if (['close_plugin_window', 'show_ready_window', 'set_window_title', 'trace_plugin_window'].includes(command)) return;
          throw new Error('Unexpected native startup call: ' + command);
        } };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    })();` });
    await send('Page.navigate', { url: `http://127.0.0.1:${address.port}/` });
    const untilDev = async (expression, label) => { for (let i = 0; i < 250; i++) { const { result } = await send('Runtime.evaluate', { expression, returnByValue: true }); if (result.value) return result.value; await sleep(40); } throw new Error('Development startup timed out: ' + label); };
    await untilDev('Boolean(window.__startupProbe)', 'native startup probe');
    await untilDev('Boolean(document.querySelector(".project-tabs"))', 'project tabs');
    await sleep(1000);
    const { result: nativeProbe } = await send('Runtime.evaluate', { expression: 'window.__startupProbe', returnByValue: true });
    assert.ok(nativeProbe.value.ticks >= 10); assert.equal(nativeProbe.value.calls.storage_bootstrap, 1); assert.ok((nativeProbe.value.calls.show_ready_window ?? 0) <= 2); assert.equal(nativeProbe.value.calls['plugin:window|show'], undefined); assert.equal(nativeProbe.value.calls['plugin:window|set_title'], undefined); assert.deepEqual(nativeProbe.value.errors, []);
    for (const name of ['设置', '信息', '扩展模块', '项目与流程']) {
      await send('Runtime.evaluate', { expression: `document.querySelector('.nav-rail [aria-label="${name}"]').click()`, userGesture: true }); await sleep(75);
    }
    checks.push({ name: 'Actual Vite development startup + StrictMode + native bootstrap simulation remains responsive', state: 'ready', projects: cache['devtoolspace.ui-simulator.workspace.v2'] ? JSON.parse(cache['devtoolspace.ui-simulator.workspace.v2']).projects.length : undefined, ...nativeProbe.value });
  }
  const report = { result: 'passed', environment: 'Preinstalled headless Edge; Tauri-equivalent release HTML nonce/hash transforms, real CSP and computed styles, opaque-origin iframe, MessageChannel, UI interaction and host rerenders', checks };
  await writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally {
  await devServer?.close(); if (send) await send('Browser.close').catch(() => undefined); socket?.close(); if (processHandle.exitCode === null) processHandle.kill(); server.close(); await writeFile(path.join(out, 'browser.log'), stderr);
  if (path.resolve(profile).startsWith(path.resolve(tmpdir()) + path.sep)) await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}
