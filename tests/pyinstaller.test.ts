import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPTIONS } from '../plugins/pyinstaller/src/options.ts';
import { isPyInstallerDraft, newPyInstallerConfig, pyInstallerArgv, validateMapping } from '../plugins/pyinstaller/src/model.ts';
import { parsePyInstallerCommand, parsePyInstallerCommands, parsePyInstallerArgv, formatPyInstallerCommand, exportPyInstallerScript, pyInstallerPaths } from '../plugins/pyinstaller/src/command.ts';
import { quoteArgument, tokenizeShell } from '../plugins/pyinstaller/src/shell.ts';
test('every public PyInstaller option and alias has a valid parseable GUI representation', () => {
  for (const option of OPTIONS) for (const alias of ['--' + option.key, ...(option.aliases ?? [])]) {
    const value = option.choices?.[0] ?? (option.kind === 'mapping' ? 'assets:assets' : option.key === 'resource' ? 'sample.dll' : 'sample'); const args = option.kind === 'flag' ? [alias, 'main.py'] : [alias, value, 'main.py'];
    assert.ok(parsePyInstallerArgv(args).options[option.key] !== undefined, alias);
  }
});
test('Windows resource and icon grammars are checked during command import as well as GUI editing', () => {
  const source = 'pyinstaller --resource "data.bin,10,DATA,0" --icon "app.exe,2" main.py';
  const config = parsePyInstallerCommand(source, { shell: 'cmd' }).config;
  assert.deepEqual(config.options.resource, ['data.bin,10,DATA,0']); assert.deepEqual(config.options.icon, ['app.exe,2']);
  for (const command of ['pyinstaller --resource data.bin main.py', 'pyinstaller --resource a.exe,1,2,3,4 main.py', 'pyinstaller --icon app.exe,abc main.py']) assert.throws(() => parsePyInstallerCommand(command, { shell: 'cmd' }));
  const variable = parsePyInstallerCommand('pyinstaller --resource "$env:RESOURCE" --optimize "$env:LEVEL" main.py', { shell: 'powershell' });
  assert.deepEqual(variable.unresolved.sort(), ['env:LEVEL', 'env:RESOURCE']); assert.throws(() => formatPyInstallerCommand(variable.config), /补全/);
});
test('incomplete drafts persist without relaxing command or build validation', () => {
  const config = newPyInstallerConfig(); config.inputs = ['']; config.options['add-data'] = ['assets:'];
  assert.equal(isPyInstallerDraft(config), true); assert.throws(() => pyInstallerArgv(config));
  assert.equal(isPyInstallerDraft({ ...config, options: { invalid: true } }), false);
  assert.equal(isPyInstallerDraft({ ...config, options: { clean: 'not-a-boolean' } }), false);
  assert.equal(isPyInstallerDraft({ ...config, launcher: { ...config.launcher, args: [null] } }), false);
});
test('strict import rejects unknown, ambiguous, missing and invalid option values', () => {
  for (const source of ['pyinstaller --invalid main.py', 'pyinstaller --name', 'pyinstaller --optimize 3 main.py', 'pyinstaller --debug main.py', 'pyinstaller --onefile=yes main.py', 'pyinstaller --collect p main.py', 'pyinstaller --add-data assets main.py', 'pyinstaller --name "broken']) assert.throws(() => parsePyInstallerCommand(source, { shell: 'cmd' }), undefined, source);
  assert.throws(() => parsePyInstallerCommand('echo pyinstaller main.py')); assert.throws(() => parsePyInstallerCommand('python script.py -m PyInstaller main.py')); assert.throws(() => parsePyInstallerCommand('python -c "print(1)" -m PyInstaller main.py'));
});
test('missing files and unknown variables do not masquerade as PyInstaller syntax errors', () => {
  const result = parsePyInstallerCommand('pyinstaller --onefile "does-not-exist.py"'); assert.equal(result.config.inputs[0], 'does-not-exist.py');
  const variable = parsePyInstallerCommand('pyinstaller --name "$APP" main.py', { shell: 'powershell' }); assert.deepEqual(variable.unresolved, ['APP']); assert.equal(variable.config.options.name, '$APP');
  const constrained = parsePyInstallerCommand('pyinstaller --optimize %LEVEL% --add-data "%DATA%" main.py', { shell: 'cmd' }); assert.equal(constrained.config.options.optimize, '%LEVEL%'); assert.deepEqual(constrained.unresolved, ['LEVEL', 'DATA']); assert.throws(() => formatPyInstallerCommand(constrained.config), /补全/);
  assert.throws(() => parsePyInstallerCommand("pyinstaller --optimize '$LEVEL' main.py", { shell: 'sh' }), /值应/);
});
test('CMD prefixes, drive changes, static assignments and redirection are parsed without execution', () => {
  const source = '@echo off\nset "ROOT=D:\\My Project"\nset "APP=Desktop App"\ncd /d "%ROOT%" && "C:\\Python313\\python.exe" -m PyInstaller -Fw --name "%APP%" --add-data "assets:assets" main.py > build.log 2>&1';
  const result = parsePyInstallerCommand(source, { shell: 'cmd' }); assert.equal(result.config.cwd, 'D:/My Project'); assert.equal(result.config.python, 'C:\\Python313\\python.exe'); assert.equal(result.config.options.name, 'Desktop App'); assert.equal(result.config.options.onefile, true); assert.equal(result.config.options.windowed, true); assert.deepEqual(result.config.inputs, ['main.py']); assert.ok(result.issues.some(i => i.code === 'redirection'));
});
test('PowerShell quoted variables and relative Set-Location are reconstructed', () => {
  const source = '$root = \'D:\\workspace\'\n$app = "工具箱"\nSet-Location -LiteralPath "$root/app"; cd ..; & \'C:\\Python\\python.exe\' -I -m PyInstaller --name=$app --hiddenimport json main.py';
  const result = parsePyInstallerCommand(source, { shell: 'powershell' }); assert.equal(result.config.cwd, 'D:/workspace'); assert.equal(result.config.options.name, '工具箱'); assert.deepEqual(result.config.launcher.args, ['-I']); assert.deepEqual(result.config.options['hidden-import'], ['json']);
  const literal = parsePyInstallerCommand("pyinstaller --name '$APP' main.py", { shell: 'powershell', variables: { APP: 'expanded' } }); assert.equal(literal.config.options.name, '$APP');
});
test('Bash exports, inline assignments and quoted paths retain shell meaning', () => {
  const result = parsePyInstallerCommand('export ROOT="/home/user/My App"\ncd "$ROOT"\nexport APP=Demo\npython3 -m PyInstaller --name "$APP" --add-data "data:assets" main.py', { shell: 'sh' });
  assert.equal(result.config.cwd, '/home/user/My App'); assert.equal(result.config.options.name, 'Demo'); assert.equal(result.config.python, 'python3');
});
test('prefix commands and shell substitutions are never evaluated', () => {
  const result = parsePyInstallerCommand('$APP = $(Get-Content secret)\nRemove-Item whatever; pyinstaller --name "$APP" main.py', { shell: 'powershell' });
  assert.ok(result.issues.some(i => i.code === 'expression')); assert.ok(result.issues.some(i => i.code === 'prefix-command')); assert.deepEqual(result.unresolved, ['APP']);
});
test('line continuation works in CMD, PowerShell and SH', () => {
  for (const [shell, marker] of [['cmd', '^'], ['powershell', '`'], ['sh', '\\']] as const) { const result = parsePyInstallerCommand(`pyinstaller ${marker}\n --onefile ${marker}\n main.py`, { shell }); assert.equal(result.config.options.onefile, true); }
});
test('repeated options, aliases, last-option-wins and concatenated short options survive parsing', () => {
  const config = parsePyInstallerCommand('pyinstaller -D -F -c -w -nDemo -pdir1 --paths dir2 --debug imports -dbootloader --optimize=-1 --collect-datas=pkg main.py').config;
  assert.equal(config.options.onedir, undefined); assert.equal(config.options.onefile, true); assert.equal(config.options.console, undefined); assert.equal(config.options.windowed, true); assert.equal(config.options.name, 'Demo'); assert.deepEqual(config.options.paths, ['dir1', 'dir2']); assert.deepEqual(config.options.debug, ['imports', 'bootloader']); assert.equal(config.options.optimize, '-1');
});
test('SPEC imports permit build options and forwarded arguments but reject makespec overrides', () => {
  const config = parsePyInstallerCommand('pyinstaller --clean --distpath out app.spec -- --mode release --value ""', { shell: 'cmd' }).config;
  assert.deepEqual(config.specArgs, ['--mode', 'release', '--value', '']); assert.equal(config.options.clean, true);
  for (const option of ['--onefile', '--uac-admin', '--windowed', '--name Demo', '--debug imports']) assert.throws(() => parsePyInstallerCommand(`pyinstaller ${option} app.spec`), /SPEC/);
});
test('argument quoting round trips spaces, Unicode, quotes and trailing Windows slashes', () => {
  const values = ['space path', '工具箱', "a'b", 'a"b', 'C:\\folder\\', '', 'A&B', 'a^b', 'a"&b', '${literal}'];
  for (const shell of ['cmd', 'powershell', 'sh'] as const) for (const value of values) { const tokens = tokenizeShell(quoteArgument(value, shell), shell); assert.equal(tokens[0].tokens[0].value, value, shell + ':' + value); }
});
test('batch file directory and escaped percent literals resolve without inventing variable values', () => {
  const result = parsePyInstallerCommand('@echo off\ncd /d "%~dp0"\npyinstaller --name "100%%PATH%%" main.py', { shell: 'cmd', filename: 'D:/app/build.cmd' });
  assert.equal(result.config.cwd, 'D:/app'); assert.equal(result.config.options.name, '100%PATH%'); assert.deepEqual(result.unresolved, []);
  const inline = parsePyInstallerCommand('APP=Demo pyinstaller --name "$APP" main.py', { shell: 'sh' }); assert.equal(inline.config.options.name, '$APP'); assert.deepEqual(inline.unresolved, ['APP']); assert.ok(inline.issues.some(issue => issue.code === 'inline-environment'));
});
test('command export and re-import preserve all structured options across shells', () => {
  const config = parsePyInstallerCommand('"C:\\Python\\python.exe" -m PyInstaller -F --name Demo --icon "app icon.ico" --hidden-import a --hidden-import b --add-data "src:assets" main.py', { shell: 'cmd' }).config;
  for (const shell of ['cmd', 'powershell', 'sh'] as const) { const result = parsePyInstallerCommand(formatPyInstallerCommand(config, shell), { shell, platform: 'windows' }).config; assert.deepEqual(result.options, config.options); assert.deepEqual(result.inputs, config.inputs); assert.equal(result.python, config.python); }
});
test('executable launchers and Python module launchers retain their intended entry point', () => {
  const entry = parsePyInstallerCommand('"C:\\Python\\Scripts\\pyinstaller.exe" main.py', { shell: 'cmd' }).config; assert.equal(entry.launcher.kind, 'executable'); assert.ok(!formatPyInstallerCommand(entry).includes(' -m '));
  const fresh = newPyInstallerConfig(); fresh.inputs = ['main.py']; assert.ok(formatPyInstallerCommand(fresh).includes("'-m' 'PyInstaller'"));
});
test('multiple PyInstaller invocations can be reviewed and selected independently', () => {
  const results = parsePyInstallerCommands('cd /d D:\\one && pyinstaller first.py\ncd ../two && pyinstaller second.py', { shell: 'cmd' }); assert.equal(results.length, 2); assert.equal(results[1].config.cwd, 'D:/two');
  assert.throws(() => parsePyInstallerCommand('pyinstaller a.py\npyinstaller b.py'), /多个/);
});
test('path review distinguishes inputs, extracted icon IDs, inline XML and output directories', () => {
  const config = parsePyInstallerCommand('pyinstaller --icon app.exe,2 --manifest "<assembly/>" --add-data "assets:assets" --distpath out main.py', { cwd: 'D:/work', shell: 'cmd' }).config;
  const refs = pyInstallerPaths(config); assert.ok(refs.some(p => p.path === 'D:/work/app.exe')); assert.ok(!refs.some(p => p.path.includes('<assembly'))); assert.ok(refs.some(p => p.path === 'D:/work/out' && p.output));
  assert.deepEqual(validateMapping('C:\\assets:assets', 'windows'), ['C:\\assets', 'assets']); assert.deepEqual(validateMapping('C:\\assets;assets', 'windows'), ['C:\\assets', 'assets']);
});
test('script exports preserve the working directory and remain parseable command sources', () => {
  const config = parsePyInstallerCommand('pyinstaller --clean main.py', { shell: 'cmd', cwd: 'D:/App' }).config;
  for (const shell of ['cmd', 'powershell', 'sh'] as const) { const imported = parsePyInstallerCommand(exportPyInstallerScript(config, shell), { shell, platform: 'windows' }); assert.equal(imported.config.cwd, 'D:/App'); assert.deepEqual(pyInstallerArgv(imported.config), pyInstallerArgv(config)); }
});
