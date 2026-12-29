import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { build } from 'vite';

const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'artifacts/startup-ui');
await mkdir(out, { recursive: true });
await build({ root, mode: 'development', logLevel: 'warn', define: { 'process.env.NODE_ENV': JSON.stringify('development') },
  build: { outDir: out, emptyOutDir: false, minify: false,
    lib: { entry: path.join(root, 'tests/fixtures/feedback-ui.tsx'), formats: ['es'], fileName: () => 'checks.mjs' } } });
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://startup.test' });
const win = dom.window, errors = [], originalError = console.error;
console.error = (...args) => { if (args[0] === 'Could not parse CSS stylesheet') return; errors.push(args.map(String).join(' ')); originalError(...args); };
win.addEventListener('error', event => errors.push(event.message));
for (const name of ['window', 'Window', 'document', 'Document', 'location', 'localStorage', 'sessionStorage', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLDialogElement', 'Element', 'Node', 'CustomEvent', 'Event', 'MutationObserver', 'customElements', 'DOMRect', 'DOMParser', 'Range']) {
  Object.defineProperty(globalThis, name, { value: name === 'window' ? win : win[name], configurable: true, writable: true });
}
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true });
globalThis.getComputedStyle = win.getComputedStyle.bind(win);
// Reproduce a hidden WebView: animation callbacks never fire, timers still do.
globalThis.requestAnimationFrame = win.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = win.cancelAnimationFrame = () => {};
win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
win.HTMLCanvasElement.prototype.getContext = () => null;
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
win.Range.prototype.getClientRects = () => [];
win.Range.prototype.getBoundingClientRect = () => new win.DOMRect();
const f = await import(pathToFileURL(path.join(out, 'checks.mjs')).href);
const container = document.getElementById('root'), checks = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, name) {
  for (let n = 0; n < 180; n++) { if (condition()) return; await sleep(20); }
  throw new Error('Timed out: ' + name);
}
const load = f.api.loadWorkspace, show = f.desktop.showWindow;
let unmount = () => {}, release;
try {
  f.mockControl.configure({ mode: 'success', delay: 'instant' });
  await f.api.restoreDemo();
  let revealed = 0;
  f.desktop.showWindow = async () => { revealed++; };
  unmount = f.mount(container, 'app');
  await until(() => Boolean(document.querySelector('.project-tabs')), 'workspace render');
  await until(() => revealed > 0, 'hidden WebView reveal');
  checks.push('Rendered workspace requests native visibility even when every animation frame is suspended');
  unmount(); await sleep(30);

  revealed = 0;
  f.api.loadWorkspace = () => new Promise(resolve => { release = resolve; });
  unmount = f.mount(container, 'app');
  await until(() => Boolean(document.querySelector('.startup-screen')), 'themed loading page');
  await until(() => revealed > 0, 'slow-bootstrap loading page reveal');
  assert.ok(document.querySelector('.startup-screen'));
  assert.equal(document.querySelector('.project-tabs'), null);
  checks.push('A stalled native bootstrap reveals the rendered loading page instead of hiding forever');
  release(await load());
  await until(() => Boolean(document.querySelector('.project-tabs')), 'bootstrap recovery');
  checks.push('Finishing bootstrap replaces the loading page with the workspace');
  unmount(); unmount = () => {}; await sleep(30);
  assert.deepEqual(errors, []);
  await writeFile(path.join(out, 'report.json'), JSON.stringify({ result: 'passed', checks }, null, 2));
  console.log(JSON.stringify({ result: 'passed', checks }, null, 2));
} finally {
  unmount(); f.api.loadWorkspace = load; f.desktop.showWindow = show;
  console.error = originalError; dom.window.close();
}
