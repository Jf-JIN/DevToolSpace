import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import runtime from '../src/plugins/runtime.generated.json' with { type: 'json' };
import { createFrameDocument } from '../src/plugins/frame-document.ts';
import { processTauriAsset } from '../scripts-test/tauri-asset-csp.mjs';

test('sandbox bootstrap hash matches its exact HTML bytes and both desktop policies', () => {
  const view = { id: 'main', title: 'Test', html: '<div id="root"></div>', css: '', js: 'const x = "</script>"; window.pluginLoaded = x;' };
  const frame = createFrameDocument(view, 'test-id');
  const script = /<script data-frame-id="test-id">([^]*?)<\/script>/.exec(frame.document)?.[1]; assert.equal(script, runtime.script);
  const hash = 'sha256-' + createHash('sha256').update(script!, 'utf8').digest('base64'); assert.equal(hash, runtime.cspHash);
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  for (const policy of [config.app.security.csp, config.app.security.devCsp, frame.document]) assert.ok(policy.includes("'" + hash + "'"));
  assert.ok(!frame.document.includes(view.js), 'Plugin code must arrive over the port, outside the trusted inline script');
  assert.deepEqual(frame.connectMessage, { type: 'dts-plugin-connect', frameId: 'test-id', code: view.js });
});

test('release asset policy preserves dynamic CSS and keeps script CSP injection enabled', () => {
  const { app: { security } } = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.deepEqual(security.dangerousDisableAssetCspModification, ['style-src']);
  const html = '<!doctype html><html><head><style>body{margin:0}</style></head><body><script>window.started=true;</script></body></html>';
  const previous = processTauriAsset(html, { ...security, dangerousDisableAssetCspModification: false });
  assert.match(previous.csp, /style-src[^;]*'nonce-/); assert.match(previous.html, /<style nonce=/);
  const current = processTauriAsset(html, security);
  assert.doesNotMatch(current.csp, /style-src[^;]*'nonce-/); assert.doesNotMatch(current.html, /<style nonce=/);
  const scriptHash = createHash('sha256').update('window.started=true;').digest('base64');
  assert.ok(current.csp.includes("'sha256-" + scriptHash + "'"));
  assert.doesNotMatch(current.csp, /script-src[^;]*'unsafe-inline'/);
});
