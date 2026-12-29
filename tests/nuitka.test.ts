import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { OPTIONS, REFERENCE_SHA256 } from '../plugins/nuitka/src/options.ts';
import { newNuitkaConfig, isNuitkaDraft, nuitkaArgv, validateNuitka, setOption, validateDataMapping, type OptionValue } from '../plugins/nuitka/src/model.ts';
import { parseNuitkaArgv, parseNuitkaCommand, parseNuitkaCommands, formatNuitkaCommand, exportNuitkaScript, nuitkaPaths } from '../plugins/nuitka/src/command.ts';
import { applyTemplate, captureTemplate, emptyTemplateLibrary, initialTemplateConfig, putTemplate, parseTemplateLibrary, mergeTemplateEdits, duplicateTemplate, importTemplates } from '../plugins/nuitka/src/templates.ts';

test('catalogue covers every option in the user supplied help snapshot',async()=>{
 const help=await readFile(new URL('../plugins/nuitka/nuitka--help.txt',import.meta.url),'utf8');
 const keys=[...help.matchAll(/^\s{2,4}--([\w-]+)(?:=[A-Z_]+)?/gm)].map(m=>m[1]);
 assert.deepEqual(OPTIONS.map(d=>d.key),keys);assert.equal(keys.length,201);assert.equal(REFERENCE_SHA256,createHash('sha256').update(help).digest('hex'));
 assert.ok(OPTIONS.every(d=>d.label&&d.hint&&d.group));
});

function valueFor(key:string):string{
 return ({'jobs':'-2','onefile-child-grace-time':'infinity','file-version':'1.2.3.4','product-version':'2.0','include-data-files':'C:/input/*.txt=data/=**/*.txt','include-data-dir':'C:/input=data/input','force-runtime-environment-variable':'TEST=value','module-parameter':'pkg.option=value','gi-version':'Gtk=3.0','report-user-provided':'test=value','container-shared-path':'C:/input=/app/input','windows-icon-from-ico':'C:/icon.ico#2','main':'other.py'} as Record<string,string>)[key]??"some value ' 中文";
}
test('all 201 controls have an argv grammar and round trip across all three shells',()=>{
 for(const shell of ['cmd','powershell','sh'] as const)for(const def of OPTIONS){
  const c=newNuitkaConfig(shell==='sh'?'linux':'windows');c.shell=shell;c.inputs=def.key==='main'?[]:['app.py'];c.python=shell==='sh'?'/path to/python3':'C:/Path To/python.exe';c.launcher.executable=c.python;
  const v:OptionValue=def.kind==='flag'?true:def.kind==='list'?[valueFor(def.key)]:def.choices?.[0]??valueFor(def.key);c.options[def.key]=v;
  const result=parseNuitkaCommand(formatNuitkaCommand(c),{shell,platform:c.platform}).config;
  assert.deepEqual(result.options,c.options,`${shell}: ${def.key}`);assert.deepEqual(result.inputs,c.inputs);assert.equal(result.python,c.python);
 }
});
test('multidist, legacy mode flags and repeated plugins preserve their meanings',()=>{
 const multi=parseNuitkaCommand('python -m nuitka --standalone --main=a.py --main=b.py --enable-plugins=pyside6 --enable-plugins=numpy',{shell:'cmd'}).config;
 assert.equal(multi.options.mode,'standalone');assert.deepEqual(multi.options.main,['a.py','b.py']);assert.deepEqual(multi.options['enable-plugins'],['pyside6','numpy']);assert.deepEqual(multi.inputs,[]);
 const c=parseNuitkaCommand('nuitka --standalone --onefile app.py',{shell:'sh'}).config;assert.equal(c.options.mode,'onefile');assert.match(formatNuitkaCommand(c),/nuitka/);
 assert.throws(()=>parseNuitkaCommand('nuitka --main=a.py b.py',{shell:'sh'}),/选择一种/);
});
test('run arguments belong after the positional script and remain independent of compiler options',()=>{
 const c=parseNuitkaCommand('nuitka --mode=onefile --run app.py --mode=testing "two words"',{shell:'sh'}).config;
 assert.equal(c.options.mode,'onefile');assert.deepEqual(c.runArgs,['--mode=testing','two words']);assert.deepEqual(parseNuitkaCommand(formatNuitkaCommand(c),{shell:'sh'}).config.runArgs,c.runArgs);
 assert.throws(()=>parseNuitkaCommand('nuitka app.py --jobs=2',{shell:'sh'}),/--run/);
 const run=parseNuitkaCommand('nuitka-run app.py arg',{shell:'sh'}).config;assert.equal(run.options.run,true);assert.deepEqual(run.runArgs,['arg']);
});
test('safe static prefix parsing restores cd and assignments without running shell code',()=>{
 const cmd=parseNuitkaCommand('cd /d "C:\\work dir"\nset APP=main.py\n"C:\\Python\\python.exe" -m nuitka --mode=onefile %APP%',{shell:'cmd'});
 assert.equal(cmd.config.cwd,'C:/work dir');assert.equal(cmd.config.inputs[0],'main.py');
 const ps=parseNuitkaCommand("$root = 'C:/root'\nSet-Location $root\n& 'C:/Python/python.exe' -X utf8 -m nuitka --include-data-dir='./data=data' ./app.py",{shell:'powershell'});
 assert.equal(ps.config.cwd,'C:/root');assert.deepEqual(ps.config.launcher.args,['-X','utf8']);
 const sh=parseNuitkaCommand("export APP='app.py'\ncd ../build\npython3 -m nuitka --mode=standalone \"$APP\"",{shell:'sh',cwd:'/work/src'});assert.equal(sh.config.cwd,'/work/build');assert.deepEqual(sh.config.inputs,['app.py']);
 assert.throws(()=>parseNuitkaCommand('echo unrelated',{shell:'sh'}),/没有找到/);
 const bad=parseNuitkaCommand("APP=$(touch /never-run)\npython3 -m nuitka \"$APP\"",{shell:'sh'});assert.ok(bad.unresolved.length);assert.throws(()=>formatNuitkaCommand(bad.config),/变量/);
});
test('malformed Nuitka commands and invalid typed values are rejected',()=>{
 for(const args of [['--no-such-option','app.py'],['--mode=unknown','app.py'],['--jobs=0','app.py'],['--file-version=1.a','app.py'],['--onefile-child-grace-time=-1','app.py'],['--include-data-dir=C:/data=/outside','app.py'],['--help=yes'],['--output-dir'],['--mode=module','--output-filename=app.exe','app.py'],['--mode=onefile','--nofollow-imports','app.py'],['--enable-plugins=pyside6','--disable-plugins=pyside6','app.py']])assert.throws(()=>parseNuitkaArgv(args),args.join(' '));
 assert.throws(()=>parseNuitkaCommand('nuitka "bad.py',{shell:'sh'}),/引号/);
 assert.throws(()=>parseNuitkaCommand('nuitka a.py\nnuitka b.py',{shell:'sh'}),/多个/);
 assert.equal(parseNuitkaCommands('nuitka a.py\nnuitka b.py',{shell:'sh'}).length,2);
 assert.throws(()=>validateDataMapping('src=../escape'));assert.deepEqual(validateDataMapping('src=dest/=**/*.txt'),['src','dest/','**/*.txt']);
});
test('query and project commands do not invent a required entry script',()=>{
 for(const command of ['nuitka --version','nuitka --help','nuitka --plugin-list','nuitka --list-package-data=numpy','nuitka --project'])assert.ok(parseNuitkaCommand(command,{shell:'sh'}));
 const c=newNuitkaConfig();c.options['output-dir']='';assert.ok(isNuitkaDraft(c));assert.throws(()=>validateNuitka(c));c.inputs=['app.py'];delete c.options['output-dir'];setOption(c,'follow-imports',true);setOption(c,'nofollow-imports',true);assert.equal(c.options['follow-imports'],undefined);
});
test('exported CMD, PowerShell and SH retain cwd, exit status, literal placeholders and run argv',()=>{
 for(const shell of ['cmd','powershell','sh'] as const){const c=newNuitkaConfig(shell==='sh'?'linux':'windows');c.shell=shell;c.cwd=shell==='sh'?'/work dir':'C:/work dir';c.python='python';c.launcher.executable=c.python;c.inputs=['app.py'];c.options={mode:'onefile',run:true,'onefile-tempdir-spec':'{CACHE_DIR}/A/%literal%'};c.runArgs=['--flag','two words',''];
 const script=exportNuitkaScript(c);assert.match(script,shell==='cmd'?/exit \/b %errorlevel%/:shell==='powershell'?/exit \$LASTEXITCODE/:/exec /);const imported=parseNuitkaCommands(script,{shell,platform:c.platform,filename:'build.'+(shell==='cmd'?'cmd':shell==='sh'?'sh':'ps1')})[0].config;assert.equal(imported.cwd,c.cwd);assert.deepEqual(imported.options,c.options);assert.deepEqual(imported.runArgs,c.runArgs);}
});
test('resource review keeps patterns and output paths separate from unchecked input paths',()=>{
 const c=newNuitkaConfig();c.inputs=['app.py'];c.cwd='C:/work';c.options={'windows-icon-from-ico':['icon.ico#2'],'include-data-files':['data/*.txt=data/'],'output-dir':'out'};const refs=nuitkaPaths(c);assert.ok(refs.some(p=>p.path==='C:/work/icon.ico'));assert.ok(refs.some(p=>p.pattern&&p.path==='C:/work/data/*.txt'));assert.ok(refs.some(p=>p.output&&p.path==='C:/work/out'));
});
test('Nuitka templates are isolated, selective, editable and survive merge and import',()=>{
 const c=newNuitkaConfig();c.inputs=['PRIVATE.py'];c.cwd='PRIVATE';c.options={mode:'onefile',jobs:'4'};
 const t=captureTemplate('常用',c,['platform'],['mode','jobs']);assert.doesNotMatch(JSON.stringify(t),/PRIVATE/);const library=putTemplate(emptyTemplateLibrary(),t,true);assert.equal(library.format,'devtoolspace.nuitka.templates');
 const target=newNuitkaConfig();target.inputs=['keep.py'];const applied=applyTemplate(target,t);assert.deepEqual(applied.inputs,['keep.py']);applied.options.jobs='8';assert.equal(t.values.options.jobs,'4');assert.deepEqual(initialTemplateConfig('linux',library,target),target);
 const extra=duplicateTemplate(library,t),fresh=putTemplate(library,extra);const next=putTemplate(library,{...t,name:'新名称'});const merged=mergeTemplateEdits(library,next,fresh);assert.equal(merged.templates.length,2);assert.equal(merged.templates[0].name,'新名称');
 assert.equal(importTemplates(library,library).templates.length,2);assert.throws(()=>parseTemplateLibrary({...library,format:'devtoolspace.pyinstaller.templates'}));
});
