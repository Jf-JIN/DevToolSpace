import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import {testTool} from '../scripts-test/tool-path.mjs';
import { newPyInstallerConfig, pyInstallerArgv, type CommandShell } from '../plugins/pyinstaller/src/model.ts';
import { exportPyInstallerScript } from '../plugins/pyinstaller/src/command.ts';
const bash = testTool('bash');
const pwsh = testTool('pwsh');
for (const shell of ['cmd', 'powershell', 'sh'] as CommandShell[]) test(`PyInstaller ${shell} script passes exact arguments and cwd to a harmless stand-in interpreter`, { skip: shell === 'cmd' ? process.platform !== 'win32' : !existsSync(shell === 'powershell' ? pwsh : bash) }, () => {
  const root = mkdtempSync(join(tmpdir(), 'dts-pyi-'));
  try {
    const cwd = join(root, '构建 %PATH% ! ^ & (space)'); mkdirSync(cwd);
    const config = newPyInstallerConfig(process.platform === 'win32' ? 'windows' : 'linux');
    config.python = process.execPath; config.launcher.args = ['-e', 'console.log(JSON.stringify({args:process.argv.slice(1),cwd:process.cwd()}))', '--'];
    config.cwd = cwd.replace(/\\/g, '/'); config.inputs = ['main.py', '另一个入口.py']; config.options = { name: 'before"&echo INJECTED"after %PATH% ! ^', onefile: true, 'add-data': ['source dir:assets'], 'hidden-import': ['json', 'http'] };
    const file = join(root, 'build.' + ({ cmd: 'cmd', powershell: 'ps1', sh: 'sh' } as const)[shell]); writeFileSync(file, exportPyInstallerScript(config, shell), 'utf8');
    const executable = shell === 'cmd' ? process.env.ComSpec ?? 'cmd.exe' : shell === 'powershell' ? pwsh : bash;
    const args = shell === 'cmd' ? ['/d', '/c', file] : shell === 'powershell' ? ['-NoProfile', '-NonInteractive', '-File', file] : [file.replace(/\\/g, '/')];
    const result = spawnSync(executable, args, { encoding: 'utf8', windowsHide: true, timeout: 8000, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    assert.equal(result.status, 0, result.stderr + String(result.error));
    const received = JSON.parse(result.stdout.trim()); assert.deepEqual(received.args, ['-m', 'PyInstaller', ...pyInstallerArgv(config)]);
    const normalized=(value:string)=>process.platform==='win32'?value.replace(/\\/g,'/').toLowerCase():value;
    assert.equal(normalized(received.cwd),normalized(config.cwd));
  } finally { assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep)); rmSync(root, { recursive: true, force: true }); }
});
