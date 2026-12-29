import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { MessageChannel } from 'node:worker_threads';
import { JSDOM, ResourceLoader } from 'jsdom';
import { connect, PortMessenger } from 'penpal';
import { build } from 'vite';
const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'artifacts/plugin-compatibility'); await mkdir(out, { recursive: true });
await build({ root, logLevel: 'warn', build: { outDir: out, emptyOutDir: false, minify: false, lib: { entry: path.join(root, 'tests/fixtures/pyinstaller-ui.ts'), formats: ['es'], fileName: () => 'pyinstaller-ui.mjs' } } });
const { host, pyinstaller, createFrameDocument, OPTIONS, OPTION_GROUPS } = await import(pathToFileURL(path.join(out, 'pyinstaller-ui.mjs')).href);
const limited = process.env.DTS_PYI_LIMITED === '1';
const parent = new JSDOM(), testHost = host(limited ? [] : undefined), source = createFrameDocument(pyinstaller.views[0], 'pyinstaller-test');
let guest, connection, transferred; let readyResolve, readyReject; const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
const deadline = setTimeout(() => readyReject(new Error('PyInstaller guest handshake timed out')), 8000);
class LocalResources extends ResourceLoader { fetch(url) { if (!url.startsWith('blob:')) throw new Error('Only locally generated test blobs are permitted'); return fetch(url).then(response => response.arrayBuffer()).then(value => Buffer.from(value)); } }
parent.window.postMessage = data => { queueMicrotask(() => {
  if (data.type !== 'dts-plugin-ready') return;
  const channel = new MessageChannel(); transferred = channel.port2;
  connection = connect({ messenger: new PortMessenger({ port: channel.port1 }), timeout: 2500, methods: { call: (method, args) => testHost.service.invoke(pyinstaller.manifest.id, method, args), ready: readyResolve, reportError: message => readyReject(new Error(message)) } });
  void connection.promise.catch(readyReject);
  guest.window.dispatchEvent(new guest.window.MessageEvent('message', { source: parent.window, data: source.connectMessage, ports: [channel.port2] }));
}); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms)); const checks = [];
async function until(fn, label) { for (let i = 0; i < 250; i++) { const value = fn(); if (value) return value; await sleep(20); } throw new Error('Timed out: ' + label); }
try {
  guest = new JSDOM(source.document, { url: 'https://plugin.test', resources: new LocalResources(), runScripts: 'dangerously', pretendToBeVisual: true, beforeParse(win) { Object.defineProperty(win, 'parent', { value: parent.window }); win.structuredClone = structuredClone; win.Blob = Blob; win.URL.createObjectURL = URL.createObjectURL; win.URL.revokeObjectURL = URL.revokeObjectURL; } });
  await ready; const win = guest.window, doc = win.document;
  const button = (text, scope = doc) => { const result = [...scope.querySelectorAll('button')].find(el => el.textContent.trim() === text); assert.ok(result, 'Missing button: ' + text); return result; };
  const label = (text, scope = doc) => { const result = [...scope.querySelectorAll('[aria-label]')].find(el => el.getAttribute('aria-label') === text); assert.ok(result, 'Missing label: ' + text); return result; };
  const set = async (el, value) => { const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value); el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); await sleep(25); };
  const click = async el => { el.click(); await sleep(30); };
  await until(() => doc.querySelector('.pyinstaller-app') && !button('↓ 导入命令').disabled, 'plugin hydration');
  await click(label('PyInstaller 插件权限')); assert.deepEqual(testHost.settingsOpened, [pyinstaller.manifest.id]);
  if (limited) {
    await set(label('Python 可执行文件'), 'C:/Python/python.exe'); assert.equal(label('Python 可执行文件').disabled, false);
    assert.equal(label('选择Python 可执行文件').disabled, true); assert.match(label('选择Python 可执行文件').title, /授权.*文件对话框/);
    assert.ok(![...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='检测'));
    await click(button('↓ 导入命令')); const modal = label('导入 PyInstaller 命令'); assert.equal(button('打开命令文件', modal).disabled, true);
    await set(label('待导入的命令', modal), 'python -m PyInstaller --onefile main.py'); await click(button('解析命令', modal));
    await until(()=>[...modal.querySelectorAll('button')].some(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())&&!b.disabled),'manual import review');await click([...modal.querySelectorAll('button')].find(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())));
    assert.match(label('PyInstaller 命令').textContent, /--onefile/); assert.ok(![...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='开始构建'));
    assert.deepEqual(testHost.service.get(pyinstaller.manifest.id).grants.permissions, []);
    checks.push('Without backend or file grants the GUI stays editable, disabled actions explain missing permissions, manual imports remain available and the gear requests only its own settings');
  } else {
  testHost.choosePath('C:/Python/python.exe'); await click(label('选择Python 可执行文件')); assert.equal(label('Python 可执行文件').value, 'C:/Python/python.exe');
  assert.ok(![...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='检测'));
  await click(button('＋ 添加入口文件')); testHost.choosePath('D:/app/main.py'); await click(label('选择入口文件 1')); await set(label('打包方式'), 'onefile'); await set(label('控制台'), 'windowed');
  assert.match(label('PyInstaller 命令').textContent, /--onefile/); assert.match(label('PyInstaller 命令').textContent, /--windowed/); assert.deepEqual(testHost.chosenKinds, ['file', 'file']); checks.push('Quick mode uses user-picked Python and entrypoint, updates the generated command without interpreter execution');
  await click(button('精细配置')); await set(label('搜索 PyInstaller 参数'), 'log-level'); await set(label('日志级别'), 'DEBUG'); await click(button('快速配置')); assert.match(label('PyInstaller 命令').textContent, /DEBUG/); checks.push('Fine options are searchable and retained when returning to quick mode');
  await click(button('精细配置')); await set(label('搜索 PyInstaller 参数'), '');
  const foundOptions = new Set();
  for (const group of Object.values(OPTION_GROUPS)) {
    await click([...doc.querySelectorAll('[role="tab"]')].find(el => el.textContent.startsWith(group)));
    for (const el of doc.querySelectorAll('[data-option]')) foundOptions.add(el.dataset.option);
  }
  assert.equal(foundOptions.size, 51); assert.deepEqual([...foundOptions].sort(), OPTIONS.map(option => option.key).sort());
  // Exercise every control against the generated command, not just its metadata.
  const defaults = new Set(['onedir', 'console']);
  for (const option of [...OPTIONS.filter(option => !defaults.has(option.key)), ...OPTIONS.filter(option => defaults.has(option.key))]) {
    await set(label('搜索 PyInstaller 参数'), option.key);
    const row = doc.querySelector(`[data-option="${option.key}"]`); assert.ok(row, option.key);
    if (option.kind === 'flag') await click(row.querySelector('input'));
    else if (option.kind === 'choice') await set(label(option.label, row), option.choices[0]);
    else if (option.kind === 'repeat-choice') await click(row.querySelector('input'));
    else if (option.kind === 'list' || option.kind === 'mapping') {
      await click(label('编辑' + option.label, row)); const editor = label('编辑' + option.label, doc.querySelector('[role="dialog"]').parentElement);
      if (option.kind === 'mapping') {
        await click(button('＋ 添加映射', editor)); await set(label(option.label + '源 1', editor), 'D:/app/assets'); await set(label(option.label + '目标 1', editor), 'assets');
      } else if (option.key === 'resource') {
        await click(button('＋ 添加资源', editor)); await set(label('资源文件 1', editor), 'D:/app/data.bin'); await click(button('应用', editor)); assert.match(editor.textContent, /同时指定资源类型和名称/); await set(label('资源类型 1', editor), '10'); await set(label('资源名称 1', editor), 'DATA');
      } else if (option.key === 'icon') {
        await click(button('＋ 添加程序图标', editor)); await set(label('图标来源 1', editor), 'exe'); await set(label('程序图标 1', editor), 'D:/app/source.exe'); await set(label('图标资源 ID 1', editor), ''); await click(button('应用', editor)); assert.match(editor.textContent, /整数/); await set(label('图标资源 ID 1', editor), '-2'); await click(button('使用系统默认图标', editor));
      } else { await click(button('＋ 添加' + option.label, editor)); await set(label(option.label + ' 1', editor), option.path ? 'D:/app/sample' : 'sample.module'); }
      await click(button('应用', editor)); assert.equal(doc.querySelector('[role="dialog"]'), null);
    } else await set(label(option.label, row), option.key === 'manifest' ? '<assembly/>' : option.path ? 'D:/app/sample' : 'Sample');
    if (!defaults.has(option.key)) assert.ok(label('PyInstaller 命令').textContent.includes('--' + option.key), option.key + ' must affect the command');
    if (!['onefile', 'windowed'].includes(option.key)) { const reset = doc.querySelector(`[data-option="${option.key}"] [aria-label="清除 --${option.key}"]`); if (reset) await click(reset); }
  }
  checks.push('All 51 public options have working controls, including structured EXE icon IDs and NONE; invalid Windows resources and incomplete icon IDs cannot be applied');
  await click(button('快速配置')); await click(button('附加资源 [0]')); let resourceEditor = label('编辑附加资源');
  testHost.choosePath('D:/app/data'); await click(button('选择文件夹', resourceEditor)); await click(button('应用', resourceEditor)); assert.match(label('PyInstaller 命令').textContent, /D:\/app\/data:\./); assert.equal(testHost.chosenKinds.at(-1), 'directory');
  await click(button('附加资源 [1]')); resourceEditor = label('编辑附加资源'); await set(label('附加资源目标 1', resourceEditor), 'changed'); await click(button('取消', resourceEditor)); assert.ok(!label('PyInstaller 命令').textContent.includes('changed'));
  checks.push('Resource mapping uses the native folder picker and cancelling a list editor preserves the existing configuration');
  await click(button('编辑版本')); let versionEditor = label('Windows 版本信息'); await set(label('文件版本', versionEditor), '2.3.4.5'); await click(button('同步版本号', versionEditor)); await click(button('添加语言', versionEditor)); await click(button('资源预览', versionEditor)); assert.match(label('版本资源预览', versionEditor).textContent, /040904B0/); await click(button('保存文件并使用', versionEditor));
  await until(() => !doc.querySelector('[role="dialog"]'), 'version file saved'); assert.match(testHost.exported.at(-1).text, /filevers=\(2, 3, 4, 5\)/); assert.match(label('版本资源文件').value, /-version\.txt$/); assert.ok(testHost.service.get(pyinstaller.manifest.id).data['pyinstaller.versionResource']);
  checks.push('The multi-language Windows version editor exports valid UTF-8 data, remembers its draft and applies the saved version-file path');
  await set(label('打包方式'), 'onefile'); await set(label('控制台'), 'windowed');
  await click(button('命令')); assert.equal(label('命令配置').hidden, false); assert.equal(label('构建配置').hidden, true);
  await click(button('复制命令')); assert.match(testHost.copied.at(-1), /PyInstaller/);
  for (const [shell, extension] of [['cmd', 'cmd'], ['powershell', 'ps1'], ['sh', 'sh']]) { await set(label('导出命令格式'), shell); await click(button('↑ 导出脚本')); assert.ok(testHost.exported.at(-1).filename.endsWith('.' + extension)); assert.match(testHost.exported.at(-1).text, /--onefile/); }
  await click(button('添加为流程步骤')); await until(() => testHost.added.length === 1, 'draft step'); assert.equal(testHost.added[0].kind, 'Sh'); checks.push('Copy, script export and appending a command step run through the permission-checked SDK');
  const previous = label('PyInstaller 命令').textContent; await click(button('↓ 导入命令')); let modal = label('导入 PyInstaller 命令');
  await set(label('待导入的命令', modal), 'pyinstaller --invalid main.py'); await click(button('解析命令', modal)); assert.match(modal.textContent, /不支持参数/); assert.equal(button('导入配置', modal).disabled, true); assert.equal(label('PyInstaller 命令').textContent, previous); checks.push('A malformed PyInstaller command is rejected without changing the existing configuration');
  await set(label('待导入的命令', modal), '@echo off\ncd /d D:\\app\nset INPUT=missing.py\n"C:\\Python\\python.exe" -m PyInstaller --name Demo --onefile "%INPUT%"'); await click(button('解析命令', modal));
  await until(() => [...modal.querySelectorAll('button')].some(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())&&!b.disabled), 'static parsed command review'); await click([...modal.querySelectorAll('button')].find(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())));
  assert.match(label('PyInstaller 命令').textContent, /Demo/); assert.match(label('PyInstaller 命令').textContent, /missing.py/); assert.equal(label('工作目录').value, 'D:/app'); checks.push('CMD cd and assignments resolve statically; commands are imported without filesystem execution checks');
  await click(button('↓ 导入命令')); modal = label('导入 PyInstaller 命令'); testHost.commandFile('pyinstaller a.py\npyinstaller b.py'); await click(button('打开命令文件', modal)); await click(button('解析命令', modal));
  await until(() => modal.querySelector('[aria-label="选择导入的 PyInstaller 命令"]'), 'multiple command selector'); await set(label('选择导入的 PyInstaller 命令', modal), '1'); await until(() => [...modal.querySelectorAll('button')].some(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())&&!b.disabled), 'second command checks'); await click([...modal.querySelectorAll('button')].find(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())));
  assert.match(label('PyInstaller 命令').textContent, /b.py/); checks.push('A command file can contain multiple PyInstaller invocations, with a choice of which configuration to import');
  assert.ok(![...doc.querySelectorAll('button')].some(b=>/^(检测|开始构建|再次构建|取消构建)$/.test(b.textContent.trim())));checks.push('Plugin exposes command generation only; no interpreter inspection or process execution actions');
  await sleep(600); const saved = testHost.service.get(pyinstaller.manifest.id).data['pyinstaller.config']; assert.equal(saved.inputs[0], 'b.py'); assert.equal(doc.documentElement.style.colorScheme, 'dark'); checks.push('Plugin settings persist in private storage and the standalone package follows the host theme');
  await click(button('↓ 导入命令')); modal = label('导入 PyInstaller 命令'); await set(label('待导入的命令', modal), 'pyinstaller --clean app.spec'); await click(button('解析命令', modal)); await until(()=>[...modal.querySelectorAll('button')].some(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())&&!b.disabled),'SPEC review');await click([...modal.querySelectorAll('button')].find(b=>['导入配置','确认问题并导入'].includes(b.textContent.trim())));
  await set(label('搜索 PyInstaller 参数'), 'name'); assert.ok(label('程序名称').disabled); assert.match(label('程序名称').closest('[data-option]').title, /SPEC/);
  await click(button('快速配置')); assert.ok(label('打包方式').disabled); assert.ok(button('附加资源 [0]').disabled); await set(label('Python 可执行文件'), 'C:/Python/python.exe'); assert.ok(![...doc.querySelectorAll('button')].some(b=>b.textContent.trim()==='再次构建'));
  checks.push('SPEC-controlled fields and quick resource shortcuts are disabled with native hover reasons while supported command options remain usable');
  }
  const report = { result: 'passed', environment: 'Compiled standalone React plugin + real Penpal SDK / PluginService in jsdom; native calls stubbed, no OS window or CSP enforcement', packageBytes: Buffer.byteLength(JSON.stringify(pyinstaller)), checks };
  await writeFile(path.join(out, limited ? 'pyinstaller-limited-ui-report.json' : 'pyinstaller-ui-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { clearTimeout(deadline); connection?.destroy(); transferred?.close(); guest?.window.close(); parent.window.close(); }
