import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mockIPC, mockWindows, clearMocks } from '@tauri-apps/api/mocks';
import { nativeApi } from '../src/api/native.ts';
import { desktop } from '../src/api/desktop.ts';
import { mockControl } from '../src/api/mock/control.ts';
import { writeCacheLocal, readCache } from '../src/utils/cache.ts';

test('native adapter uses Rust IPC, streams real event contracts, and preserves errors', async () => {
  const previous = globalThis.window;
  const nativeFlag = Object.getOwnPropertyDescriptor(globalThis, 'isTauri');
  Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: true });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: Object.assign(new EventTarget(), { crypto: globalThis.crypto }) });
  const workspace = { schema_version: 1, revision: 3, projects: [], settings: { max_concurrent: 4, environments: [{ name: 'dev', protected: false }] } };
  const calls: { command: string; args: Record<string, unknown> }[] = [];
  let events: { onmessage: (event: unknown) => void } | undefined;
  let finishSsh: (() => void) | undefined;
  mockControl.configure({ mode: 'failure', delay: 'instant' });
  mockIPC((command, value) => {
    const args = value as Record<string, unknown>; calls.push({ command, args });
    switch (command) {
      case 'storage_bootstrap': return { paths: { mode: 'system', platform: 'windows', configDir: 'C:/test/config', stateDir: 'C:/test/state' }, cache: {} };
      case 'storage_write': return;
      case 'backend_bootstrap': return { workspace, data_dir: 'C:/test/config', shells: [], histories: [], warnings: [], active_run_id: null };
      case 'backend_preview': return { preview_id: 'preview', revision: 3 };
      case 'backend_start': events = args.onEvent as typeof events; return 'native-run';
      case 'backend_input': throw '当前步骤没有可用的输入通道';
      case 'ssh_test': return new Promise<void>(resolve => { finishSsh = resolve; });
      case 'ssh_cancel': return;
      case 'ssh_set_password': return;
      case 'ssh_password_status': return true;
      default: throw new Error('Unexpected native call: ' + command);
    }
  });
  try {
    writeCacheLocal('devtoolspace.ui-simulator.workspace.v2','STALE');
    writeCacheLocal('devtoolspace.locale.v1','"zh-CN"');
    writeCacheLocal('devtoolspace.onboarding.v1','{"version":1,"status":"completed"}');
    const boot = await nativeApi.loadWorkspace(); assert.equal(boot.workspace.revision, 3);assert.notEqual(readCache('devtoolspace.ui-simulator.workspace.v2'),'STALE');assert.equal(calls.filter(c=>c.command==='storage_write').length,0);
    assert.equal(readCache('devtoolspace.locale.v1'),'null','A missing native language preference must allow system-language detection');
    assert.equal(readCache('devtoolspace.onboarding.v1'),'null','Native configuration is authoritative even when the WebView retains an old guide flag');
    await nativeApi.previewRun(['project']);
    assert.deepEqual(calls.at(-1), { command: 'backend_preview', args: { workspace: null, selection: { kind: 'projects', projectIds: ['project'] }, dirty: false } });
    const delivered: unknown[] = [];
    assert.equal(await nativeApi.startRun('preview', ['dev'], { onmessage: event => delivered.push(event) }), 'native-run');
    const finished = { type: 'Finished', data: { run_id: 'native-run', state: 'Success' } }; events!.onmessage(finished); assert.deepEqual(delivered, [finished]);
    await assert.rejects(nativeApi.sendInput('native-run', 'task', 'hello', true), reason => String(reason).includes('没有可用'));
    const config = { config_id: 'test', host: '127.0.0.1', port: 22, username: 'test', auth: { type: 'Password' as const }, host_key_sha256: 'SHA256:test', max_concurrent: 1 };
    await nativeApi.setSshPassword(config, 'fixture-password');
    assert.deepEqual(calls.at(-1), { command: 'ssh_set_password', args: { config, password: 'fixture-password' } });
    assert.equal(await nativeApi.sshPasswordStatus(config), true);
    const controller = new AbortController();
    const connection = nativeApi.testBinding(config, controller.signal);
    await Promise.resolve();
    const request = calls.at(-1)!; assert.equal(request.command, 'ssh_test'); assert.equal(typeof request.args.requestId, 'string');
    controller.abort(); await assert.rejects(connection, reason => (reason as Error).name === 'AbortError');
    assert.deepEqual(calls.at(-1), { command: 'ssh_cancel', args: { requestId: request.args.requestId } });
    finishSsh!(); await Promise.resolve();
  } finally { clearMocks(); Object.defineProperty(globalThis, 'window', { configurable: true, value: previous }); if (nativeFlag) Object.defineProperty(globalThis, 'isTauri', nativeFlag); else Reflect.deleteProperty(globalThis, 'isTauri'); }
});

test('desktop IPC has no plugin execution command',()=>{
 const commands=readFileSync(new URL('../src-tauri/src/lib.rs',import.meta.url),'utf8');
 assert.ok(!commands.includes('backend_plugin_call'));assert.ok(!commands.includes('plugin_execute'));assert.ok(commands.includes('read_plugin_directory'));
 assert.ok(commands.includes('import_plugin_file'));
 const capabilities=JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json',import.meta.url),'utf8'));
 assert.ok(capabilities.permissions.includes('allow-import-plugin-file'));
});

test('window layout reset waits for the native operation and surfaces failures', async () => {
  const previous = globalThis.window;
  const nativeFlag = Object.getOwnPropertyDescriptor(globalThis, 'isTauri');
  const calls: string[] = [];
  let release: (() => void) | undefined;
  let fail = false, finished = false;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  mockIPC(command => {
    calls.push(command);
    if (fail) throw 'unable to write window.json';
    return new Promise<void>(resolve => { release = resolve; });
  });
  Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: true });
  try {
    const reset = desktop.resetWindowGeometry().then(() => { finished = true; });
    await Promise.resolve();
    assert.deepEqual(calls, ['reset_main_window_geometry']);
    assert.equal(finished, false);
    release!(); await reset;
    assert.equal(finished, true);
    fail = true;
    await assert.rejects(desktop.resetWindowGeometry(), reason => reason === 'unable to write window.json');
    Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: false });
    await assert.rejects(desktop.resetWindowGeometry(), /Available in the desktop app/);
    assert.equal(calls.length, 2);
  } finally {
    clearMocks(); Object.defineProperty(globalThis, 'window', { configurable: true, value: previous });
    if (nativeFlag) Object.defineProperty(globalThis, 'isTauri', nativeFlag); else Reflect.deleteProperty(globalThis, 'isTauri');
  }
});

test('close flushes window size before destruction and tolerates preference write failures', async () => {
  const previous = globalThis.window;
  const previousWarning = console.warn;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  const calls: string[] = [];
  const warnings: unknown[][] = [];
  console.warn = (...args) => { warnings.push(args); };
  let release: (() => void) | undefined;
  let fail = false;
  mockWindows('main');
  mockIPC(command => {
    calls.push(command);
    if (command === 'remember_main_window_size') {
      if (fail) throw 'config directory is read-only';
      return new Promise<void>(resolve => { release = resolve; });
    }
  });
  try {
    const closing = nativeApi.closeWindow();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['remember_main_window_size']);
    release!();
    await closing;
    assert.deepEqual(calls, ['remember_main_window_size', 'plugin:window|destroy']);
    calls.length = 0;
    fail = true;
    await nativeApi.closeWindow();
    assert.deepEqual(calls, ['remember_main_window_size', 'plugin:window|destroy']);
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = previousWarning;
    clearMocks();
    Object.defineProperty(globalThis, 'window', { configurable: true, value: previous });
  }
});
