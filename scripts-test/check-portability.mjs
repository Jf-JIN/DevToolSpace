import assert from 'node:assert/strict';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp,mkdir,readdir,readFile,writeFile,copyFile,rm,stat} from 'node:fs/promises';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/portability');
const withoutLock=process.argv.includes('--without-lock'),offline=!process.argv.includes('--online');
await mkdir(out,{recursive:true});
const temporary=await mkdtemp(path.join(tmpdir(),'dts-portability-')),application=path.join(temporary,'Application copy');
const excluded=new Set(['node_modules','target','dist','gen','.git','.runtime','artifacts']);
const generated=new Set(['runtime.generated.json','devkit.generated.json','plugin.generated.json']);
let fileCount=0;
async function copyTree(from,to){
 await mkdir(to,{recursive:true});
 for(const entry of await readdir(from,{withFileTypes:true})){
  if(excluded.has(entry.name)||generated.has(entry.name))continue;
  const source=path.join(from,entry.name),destination=path.join(to,entry.name);
  if(entry.isDirectory())await copyTree(source,destination);
  else if(entry.isFile()){await copyFile(source,destination);fileCount++;}
  else throw Error('Source export contains a non-regular file: '+source);
 }
}
const npmCli=[process.env.npm_execpath,path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),path.join(path.dirname(process.execPath),'../lib/node_modules/npm/bin/npm-cli.js')].find(file=>file&&existsSync(file));
assert.ok(npmCli,'Run this check using npm run test:portability so npm_execpath is available.');
const steps=[];
async function run(name,program,args,cwd=application,timeout=240000,env=process.env){
 const child=spawn(program,args,{cwd,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let log='';
 child.stdout.on('data',data=>{log+=data;});child.stderr.on('data',data=>{log+=data;});
 const timer=setTimeout(()=>{child.kill();},timeout);
 const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);}).finally(()=>clearTimeout(timer));
 await writeFile(path.join(out,name+'.log'),log);assert.equal(code,0,`${name} failed:\n${log.slice(-6000)}`);steps.push(name);console.log('Portable copy passed: '+name);return log;
}
try{
 await mkdir(application,{recursive:true});
 for(const directory of ['plugins','public','resources','scripts','scripts-test','src','src-tauri','tests'])await copyTree(path.join(root,directory),path.join(application,directory));
 for(const file of ['index.html','package.json','tsconfig.json','tsconfig.node.json','vite.config.ts']){await copyFile(path.join(root,file),path.join(application,file));fileCount++;}
 const locked=!withoutLock&&existsSync(path.join(root,'package-lock.json'));
 if(locked){await copyFile(path.join(root,'package-lock.json'),path.join(application,'package-lock.json'));fileCount++;}
 assert.equal(existsSync(path.join(temporary,'docs')),false);
 assert.equal(existsSync(path.join(application,'plugin-tools')),false);
 assert.equal(existsSync(path.join(application,'.cargo')),false);
 assert.equal(existsSync(path.join(application,'package-lock.json')),locked);
 const report={result:'running',copiedFiles:fileCount,lockedDependencies:locked,offline,excluded:['external docs','original .cargo',...(!locked?['package-lock.json']:[]),'node_modules','plugin-tools','generated plugin payloads','dist','target'],steps};
 await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));
 await run('install',process.execPath,[npmCli,locked?'ci':'install',...(offline?['--offline']:[]),'--ignore-scripts','--no-audit','--no-fund',...(!locked?['--package-lock=false']:[])]);
 for(const script of ['build','plugins:build','plugins:typecheck'])await run(script.replaceAll(':','-'),process.execPath,[npmCli,'run',script]);
 await run('focused-tests',process.execPath,['--experimental-strip-types','--test','tests/portability.test.ts','tests/languages.test.ts','tests/plugin-devkit.test.ts','tests/plugin-runtime.test.ts','tests/nuitka.test.ts']);
 const kit=JSON.parse(await readFile(path.join(application,'src/plugins/devkit.generated.json'),'utf8'));
 for(const language of ['en','zh-CN'])assert.equal(kit.files.find(file=>file.path===`docs/README.${language}.md`).content,await readFile(path.join(application,`resources/plugin-devkit/docs/README.${language}.md`),'utf8'));
 for(const name of ['pyinstaller','nuitka','crypto-tools']){const pack=JSON.parse(await readFile(path.join(application,`plugins/${name}/plugin.generated.json`),'utf8'));assert.ok(pack.views[0].js.length);assert.equal(pack.views[0].js.includes(root),false);}
 assert.equal(existsSync(path.join(temporary,'docs')),false,'Build must not create sibling communication docs');
 const metadata=JSON.parse(await run('cargo-metadata','cargo',['metadata','--offline','--no-deps','--format-version','1','--manifest-path',path.join(application,'src-tauri/Cargo.toml')]));
 assert.equal(path.resolve(metadata.workspace_root),path.join(application,'src-tauri'));
 for(const pkg of metadata.packages)assert.ok(path.resolve(pkg.manifest_path).startsWith(application+path.sep));
 // A shared dependency cache is allowed only as an explicit test-run override, never in copied configuration.
 if(process.argv.includes('--rust')){
  const args=['check','--offline','--workspace','--manifest-path',path.join(application,'src-tauri/Cargo.toml')];
  if(process.env.DTS_PORTABILITY_CARGO_TARGET)args.push('--target-dir',process.env.DTS_PORTABILITY_CARGO_TARGET);
  await run('cargo-check','cargo',args,application,600000);
 }
 assert.ok((await stat(path.join(application,'dist/index.html'))).isFile());
 Object.assign(report,{result:'passed',sdkVersion:kit.sdkVersion,rustCheck:process.argv.includes('--rust'),sharedCargoCache:Boolean(process.env.DTS_PORTABILITY_CARGO_TARGET),checks:['Application copied outside the repository with a space in its path','No sibling docs, source-node_modules links or generated SDK','Dependency install, host and three business plugin builds','Language resources, SDK source/guide packaging and focused tests','Cargo workspace resolves exclusively within copied source']});
 await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}catch(error){await writeFile(path.join(out,'failure.txt'),String(error));throw error;}
finally{
 assert.equal(path.dirname(path.resolve(temporary)),path.resolve(tmpdir()));assert.ok(path.basename(temporary).startsWith('dts-portability-'));
 await rm(temporary,{recursive:true,force:true,maxRetries:3});
}
