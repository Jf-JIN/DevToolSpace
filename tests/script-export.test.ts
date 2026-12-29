import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import {testTool} from '../scripts-test/tool-path.mjs';
import { initialWorkspace, newBinding, newFlow, newProject, newStep } from '../src/api/mock/factories.ts';
import { createPackage } from '../src/utils/exchange.ts';
import { archiveFiles } from '../src/utils/archive.ts';
import { buildScriptBundle, prepareScriptBundle, quoteCmdArgument, scriptArtifact } from '../src/utils/script-export.ts';
import type { CommandKind, WorkProject, WorkStep } from '../src/types/index';
const bash = testTool('bash');
function fixture() { const workspace = initialWorkspace(); const project = newProject('blank', '示例项目'); workspace.projects = [project]; return { workspace, project }; }
function command(name: string, text: string, kind: CommandKind = 'Cmd') { const step = newStep(name); if ('command' in step.step_config.body.config) { step.step_config.body.config.kind = kind; step.step_config.body.config.command = text; } return step; }
function packOf(project: WorkProject) { const { workspace } = fixture(); workspace.projects = [project]; return createPackage(workspace, { kind: 'project', ids: [project.project_id] }); }
function withTemp<T>(run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'dts-scripts-')); try { return run(root); } finally { assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep)); rmSync(root, { recursive: true, force: true }); }
}
function writeBundle(root: string, files: { path: string; content: string }[]) { for (const file of files) { const path = join(root, file.path); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, file.content, 'utf8'); } }
function runCmd(file: string, env = process.env) { return spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', file], { encoding: 'utf8', env, windowsHide: true, timeout: 8000 }); }
function runBash(file: string) { return spawnSync(bash, [file.replace(/\\/g, '/')], { encoding: 'utf8', windowsHide: true, timeout: 8000 }); }

test('multi-flow archives contain separate entry scripts and a sequential combined entry, with no scheduler payload', () => {
  const { project } = fixture(); const second = newFlow('服务 B'); project.flows.push(second);
  project.flows[0].steps = [command('构建', 'echo BUILD')]; second.steps = [command('发布', 'echo DEPLOY')]; second.depends_on = [project.flows[0].flow_id];
  const pack = packOf(project);
  for (const format of ['cmd', 'sh'] as const) {
    if (format === 'sh') for (const f of project.flows) for (const s of f.steps) if ('command' in s.step_config.body.config) s.step_config.body.config.kind = 'Bash';
    const bundle = buildScriptBundle(format === 'sh' ? packOf(project) : pack, format); assert.equal(bundle.flowCount, 2); assert.equal(bundle.entries.length, 2);
    assert.equal(bundle.files[0].path, `run-all.${format}`); assert.ok(bundle.entries.every(e => e.path.endsWith('.' + format)));
    const all = bundle.files[0].content; assert.ok(all.indexOf('echo BUILD') < all.indexOf('echo DEPLOY')); assert.doesNotMatch(all, /require\(|DEVTOOLSPACE_NODE_PAYLOAD|node -e|Promise\.race|ExecutionPlan/);
    for (const archive of ['zip', 'tar'] as const) { const artifact = scriptArtifact(bundle, archive); assert.ok(artifact.filename.endsWith('.' + archive)); assert.equal(artifact.mime, archive === 'zip' ? 'application/zip' : 'application/x-tar'); }
  }
});

test('ZIP and TAR interoperate with the system archiver and preserve Chinese names and exact script contents', () => withTemp(root => {
  const files = [{ path: '001-部署流程.cmd', content: '@echo off\r\necho 部署成功\r\n' }, { path: 'resources/重启.sh', content: '#!/bin/sh\necho "ready"\n', executable: true }];
  for (const format of ['zip', 'tar'] as const) {
    const file = join(root, 'scripts.' + format); writeFileSync(file, archiveFiles(files, format)); const output = join(root, format); mkdirSync(output);
    const result = spawnSync('tar', ['-xf', file, '-C', output], { encoding: 'utf8', windowsHide: true, timeout: 5000 }); assert.equal(result.status, 0, result.stderr + String(result.error));
    for (const entry of files) assert.equal(readFileSync(join(output, entry.path), 'utf8'), entry.content);
  }
  assert.throws(() => archiveFiles([{ path: '../escape.cmd', content: 'echo bad' }], 'zip'), /无效/);
  assert.throws(() => archiveFiles([files[0], files[0]], 'tar'), /重复/);
}));

test('native CMD arguments preserve shell punctuation, quotes, percent signs, empty values and trailing slashes', { skip: process.platform !== 'win32' }, () => withTemp(root => {
  const args = ['', 'plain', '空格 and space', '%PATH% ! & | < > ( ) ^', 'before"&echo INJECTED"after', 'C:\\folder with spaces\\', 'two\\\\"quoted'];
  const code = 'console.log(JSON.stringify(process.argv.slice(1)))'; const file = join(root, 'arguments.cmd');
  writeFileSync(file, ['@echo off', 'setlocal DisableDelayedExpansion', 'chcp 65001 >nul', [quoteCmdArgument(process.execPath), '-e', quoteCmdArgument(code), '--', ...args.map(quoteCmdArgument)].join(' '), ''].join('\r\n'));
  const run = runCmd(file); assert.equal(run.status, 0, run.stderr); assert.deepEqual(JSON.parse(run.stdout.trim()), args);
}));

test('CMD fail policies and separate step processes preserve early exit, directory and environment boundaries', { skip: process.platform !== 'win32' }, () => withTemp(root => {
  const { project } = fixture(); project.root_dir = root;
  const first = command('退出', 'set "DTS_LOCAL_ONLY=one"\nexit /b 7'); first.step_config.policy.fail_policy = 'Continue';
  project.flows[0].steps = [first, command('继续', 'if defined DTS_LOCAL_ONLY exit /b 33\necho AFTER_FAILURE')];
  let bundle = buildScriptBundle(packOf(project), 'cmd'); writeBundle(root, bundle.files); let run = runCmd(join(root, bundle.entries[0].path)); assert.equal(run.status, 7, run.stdout + run.stderr); assert.match(run.stdout, /AFTER_FAILURE/);
  first.step_config.policy.fail_policy = 'Stop'; bundle = buildScriptBundle(packOf(project), 'cmd'); writeBundle(root, bundle.files); run = runCmd(join(root, bundle.entries[0].path)); assert.equal(run.status, 7); assert.doesNotMatch(run.stdout, /AFTER_FAILURE/);
}));

test('SH scripts execute raw multiline text in sequence, preserve variables and isolate step environment', { skip: !bash }, () => withTemp(root => {
  const { project } = fixture(); project.root_dir = root.replace(/\\/g, '/');
  project.variables = { message: 'Hello native shell' }; project.environment_sets = [{ id: 'shell-env', name: 'shell', scope: 'local', autoLoad: false, values: { DTS_TEST_ENV: 'literal "$HOME" & value\nline two' } }];
  const first = command('第一步', "printf '%s\\n' '${message}'\nprintf '%s\\n' \"$DTS_TEST_ENV\"", 'Bash'); if ('command' in first.step_config.body.config) first.step_config.body.config.environment_set_ids = ['shell-env'];
  project.flows[0].steps = [first, command('第二步', 'test -z "$DTS_TEST_ENV" || exit 4\nprintf \'%s\\n\' SECOND', 'Sh')];
  project.flows[0].groups = [{ id: 'parallel', name: '并行组', mode: 'parallel-any', step_ids: project.flows[0].steps.map(s => s.step_id) }];
  const bundle = buildScriptBundle(packOf(project), 'sh'); assert.equal(bundle.files.length, 1); writeBundle(root, bundle.files);
  const result = runBash(join(root, bundle.entries[0].path)); assert.equal(result.status, 0, result.stdout + result.stderr); assert.match(result.stdout, /Hello native shell/); assert.ok(result.stdout.includes('literal "$HOME" & value\nline two')); assert.ok(result.stdout.indexOf('Hello') < result.stdout.indexOf('SECOND'));
}));

test('uploads/downloads generate scp with ports, keys, all targets and no generated payload scripts', () => {
  const { project } = fixture(); project.ssh_bindings = [newBinding('一号', project.environment, '192.0.2.10'), newBinding('二号', project.environment, '2001:db8::1')];
  project.ssh_bindings[0].config.port = 2222; project.ssh_bindings[0].config.auth = { type: 'PrivateKeyFile', value: 'C:/keys/private key' };
  const steps: WorkStep[] = ['Upload', 'Download'].map(type => { const s = newStep(type); s.step_config.body = { type: type as 'Upload' | 'Download', config: { config_id: 'cfg-' + type, binding_id: '', local_path: 'C:/build output/app.zip', remote_path: '/opt/release dir/app.zip' } }; return s; }); project.flows[0].steps = steps;
  for (const format of ['cmd', 'sh'] as const) {
    const bundle = buildScriptBundle(packOf(project), format); assert.equal(bundle.files.length, 1); assert.equal(bundle.files.filter(f => f.path.startsWith('resources/')).length, 0);
    const text = bundle.files[0].content; assert.equal((text.match(/(?:"scp"|'scp') /g) ?? []).length, 4); assert.ok(text.includes('2222')); assert.ok(text.includes('private key')); assert.ok(text.includes('deploy@[2001:db8::1]:/opt/release dir/app.zip')); assert.ok(text.includes('StrictHostKeyChecking=yes')); assert.ok(text.includes('host_key_sha256') === false);
  }
});

test('SSH commands preserve multiline shell code and interactive CMD payloads are staged using scp and ssh', () => {
  const { project } = fixture(); const server = newBinding('测试服务器', project.environment, '192.0.2.30'); project.ssh_bindings = [server];
  const step = newStep('重启'); step.step_config.body = { type: 'RemoteCommand', config: { config_id: 'remote-code', binding_id: '', kind: 'Bash', cwd: '/opt/project root', command: 'echo "first"\nread -r answer\necho "$answer"', interactive: true } }; project.flows[0].steps = [step];
  const cmd = buildScriptBundle(packOf(project), 'cmd'); assert.equal(cmd.files.filter(f => f.path.endsWith('.sh')).length, 1); assert.ok(cmd.files[0].content.includes('"scp"')); assert.ok(cmd.files[0].content.includes('mkdir --')); assert.ok(cmd.files[0].content.includes('rmdir --')); assert.equal(cmd.files.find(f => f.path.endsWith('.sh'))!.content, step.step_config.body.config.command);
  const sh = buildScriptBundle(packOf(project), 'sh'); assert.equal(sh.files.length, 1); assert.ok(sh.files[0].content.includes('read -r answer\n')); assert.ok(sh.files[0].content.includes('"$answer"')); assert.ok(sh.files[0].content.includes('/opt/project root'));
  if (bash) withTemp(root => { const file = join(root, 'ssh-syntax.sh'); writeFileSync(file, sh.files[0].content); const check = spawnSync(bash, ['-n', file.replace(/\\/g, '/')], { encoding: 'utf8', windowsHide: true }); assert.equal(check.status, 0, check.stderr); });
});

test('local source files are read once, copied verbatim, invoked with arguments, and packaged with each flow', async () => {
  const { project } = fixture(); const node = command('脚本文件', '', 'Custom'); if ('command' in node.step_config.body.config) {
    node.step_config.body.config.source = { type: 'script', path: 'scripts/task.js', arguments: '--message "hello world"' }; node.step_config.body.config.interpreter = { source: 'custom', name: 'Node', executable: process.execPath, command_args: '-e', script_args: '', syntax: 'javascript' };
  }
  project.flows[0].steps = [node]; project.ssh_bindings.push(newBinding('目标一', project.environment, '192.0.2.1'), newBinding('目标二', project.environment, '192.0.2.2'));
  let reads = 0; const source = 'console.log(process.argv.slice(2).join(" "));\n';
  const bundle = await prepareScriptBundle(packOf(project), 'cmd', { includeLocalFiles: true, readScript: async path => { assert.equal(path, 'scripts/task.js'); reads++; return source; } });
  assert.equal(reads, 1); assert.equal(bundle.files.filter(f => f.path.endsWith('.js')).length, 1); assert.equal(bundle.files.find(f => f.path.endsWith('.js'))!.content, source); assert.ok(scriptArtifact(bundle, 'zip').filename.endsWith('.zip'));
  withTemp(root => { writeBundle(root, bundle.files); if (process.platform === 'win32') { const result = runCmd(join(root, bundle.entries[0].path)); assert.equal(result.status, 0, result.stdout + result.stderr); assert.equal((result.stdout.match(/--message hello world/g) ?? []).length, 2); } });
  const referenced = buildScriptBundle(packOf(project), 'cmd'); assert.equal(referenced.files.length, 1); assert.ok(referenced.files[0].content.includes('scripts/task.js'));
});

test('PowerShell text is readable in a companion file with UTF-8 BOM and runs through its actual interpreter', () => {
  const { project } = fixture(); project.flows[0].steps = [command('构建', 'Write-Output "你好"', 'WindowsPowerShell')];
  const bundle = buildScriptBundle(packOf(project), 'cmd'); const file = bundle.files.find(f => f.path.endsWith('.ps1'))!; assert.equal(file.content, '\uFEFFWrite-Output "你好"'); assert.ok(bundle.files[0].content.includes('powershell.exe')); assert.ok(bundle.files[0].content.includes('-File')); assert.doesNotMatch(bundle.files[0].content, /FromBase64String|EncodedCommand|node -e/);
  if (process.platform === 'win32') withTemp(root => { writeBundle(root, bundle.files); const run = runCmd(join(root, bundle.entries[0].path)); assert.equal(run.status, 0, run.stderr); assert.match(run.stdout, /你好/); });
});

test('included CMD files retain their own labels and positional arguments', { skip: process.platform !== 'win32' }, async () => {
  const { project } = fixture(); const step = command('批处理脚本', ''); if ('command' in step.step_config.body.config) step.step_config.body.config.source = { type: 'script', path: 'source/build.cmd', arguments: '"hello world"' }; project.flows[0].steps = [step];
  const bundle = await prepareScriptBundle(packOf(project), 'cmd', { includeLocalFiles: true, readScript: async () => '@echo off\r\ngoto start\r\nexit /b 9\r\n:start\r\necho FILE_ARG:%~1\r\nexit /b 0\r\n' });
  withTemp(root => { writeBundle(root, bundle.files); const run = runCmd(join(root, bundle.entries[0].path)); assert.equal(run.status, 0, run.stdout + run.stderr); assert.match(run.stdout, /FILE_ARG:hello world/); });
});

test('included SH files receive script arguments without rewriting their source', { skip: !bash }, async () => {
  const { project } = fixture(); const step = command('Shell 文件', '', 'Bash'); if ('command' in step.step_config.body.config) step.step_config.body.config.source = { type: 'script', path: 'source/build.sh', arguments: '"hello world"' }; project.flows[0].steps = [step];
  const source = '#!/usr/bin/env bash\nprintf \'FILE_ARG:%s\\n\' "$1"\n'; const bundle = await prepareScriptBundle(packOf(project), 'sh', { includeLocalFiles: true, readScript: async () => source });
  assert.equal(bundle.files.find(f => f.path.startsWith('resources/'))!.content, source);
  withTemp(root => { writeBundle(root, bundle.files); const run = runBash(join(root, bundle.entries[0].path)); assert.equal(run.status, 0, run.stdout + run.stderr); assert.match(run.stdout, /FILE_ARG:hello world/); });
});
