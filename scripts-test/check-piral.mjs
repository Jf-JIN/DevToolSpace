import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { build, createServer, optimizeDeps, resolveConfig } from 'vite';
import { JSDOM } from 'jsdom';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'artifacts', 'plugin-compatibility');
await mkdir(out, { recursive: true });
const config = await resolveConfig({ root, logLevel: 'warn', cacheDir: path.join(out, 'vite-cache'), server: { middlewareMode: true, hmr: false, watch: null } }, 'serve');
await optimizeDeps(config, true);
const dev = await createServer(config);
try {
  const transformed = await dev.transformRequest('/node_modules/piral-core/lib/helpers.js');
  assert.ok(transformed?.code.includes('/src/plugins/piral-adapter.tsx'), 'development mode must use the host adapter');
  assert.ok(!transformed.code.includes('require(\'./lib/codegen\')'), 'CLI-only codegen must not enter the browser');
} finally { await dev.close(); }
process.env.NODE_ENV = 'production';
await build({ root, logLevel: 'warn', define: { 'process.env.NODE_ENV': JSON.stringify('production') }, build: {
  outDir: out, emptyOutDir: false, minify: false,
  lib: { entry: path.join(root, 'tests/fixtures/piral-compat.tsx'), formats: ['es'], fileName: () => 'piral-compat.mjs' },
} });
const dom = new JSDOM('<div id="root"></div>', { url: 'https://devtoolspace.test' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement,
  location: dom.window.location, localStorage: dom.window.localStorage, CustomEvent: dom.window.CustomEvent,
  customElements: dom.window.customElements, MutationObserver: dom.window.MutationObserver,
  requestAnimationFrame: callback => setTimeout(callback, 0), cancelAnimationFrame: clearTimeout });
const { mount } = await import(pathToFileURL(path.join(out, 'piral-compat.mjs')).href);
const container = document.getElementById('root');
const app = mount(container);
assert.equal(container.querySelector('button').textContent, '点击 0');
container.querySelector('button').click();
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(container.querySelector('button').textContent, '点击 1');
app.disable(); assert.equal(container.querySelector('button'), null);
app.enable(); assert.equal(container.querySelectorAll('button').length, 1);
app.unmount(); assert.equal(container.textContent, '');
const require = createRequire(import.meta.url);
const check = { piral: require('piral-core/package.json').version, react: require('react/package.json').version, vite: require('vite/package.json').version, result: 'passed',
  checks: ['Vite development dependency optimization and module transform (middleware only; no listening port)', 'Vite production bundle', 'React 19 StrictMode mount', 'interactive component state', 'unregister extension', 're-register without duplicates', 'unmount'],
  integration: 'Custom app.codegen adapter; existing navigation retained; no remote pilet loader or runtime eval required',
  limitations: ['DOM tested with jsdom; operating-system WebView not clicked', 'Native desktop and standalone builds are checked separately'] };
await writeFile(path.join(out, 'report.json'), JSON.stringify(check, null, 2));
dom.window.close(); console.log(JSON.stringify(check, null, 2));
