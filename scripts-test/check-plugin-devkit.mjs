import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { zipFiles } from '../src/utils/archive.ts';
import { parsePluginFolder } from '../src/plugin-sdk/folder.ts';
import { CORE_PERMISSIONS } from '../src/plugin-sdk/permissions.ts';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/plugin-devkit');
const kit=JSON.parse(await readFile(path.join(root,'src/plugins/devkit.generated.json'),'utf8'));
await mkdir(out,{recursive:true});
const zip=zipFiles(kit.files.map(file=>({...file,path:'devtoolspace-plugin-devkit/'+file.path})));
await writeFile(path.join(out,`DevToolSpace-plugin-devkit-${kit.sdkVersion}-api${kit.pluginApiVersion}.zip`),zip);
const temporary=await mkdtemp(path.join(tmpdir(),'dts-devkit-'));
async function npm(command,cwd){
  const proc=process.platform==='win32'?spawn(process.env.ComSpec??'cmd.exe',['/d','/s','/c','npm '+command],{cwd,windowsHide:true}):spawn('npm',command.split(' '),{cwd});
  let log='';proc.stdout.on('data',data=>{log+=data;});proc.stderr.on('data',data=>{log+=data;});
  const timeout=setTimeout(()=>proc.kill(),180000);
  const code=await new Promise((resolve,reject)=>{proc.on('error',reject);proc.on('close',resolve);}).finally(()=>clearTimeout(timeout));
  await writeFile(path.join(out,command.startsWith('install')?'install.log':'build.log'),log);
  assert.equal(code,0,log);return log;
}
try{
  // Extract the actual exported ZIP into an unrelated temporary directory. No repo paths or node_modules links.
  let position=0,count=0;const data=new DataView(zip.buffer,zip.byteOffset,zip.byteLength),decoder=new TextDecoder();
  while(data.getUint32(position,true)===0x04034b50){
    assert.equal(data.getUint16(position+8,true),0);const size=data.getUint32(position+18,true),nameLength=data.getUint16(position+26,true),extra=data.getUint16(position+28,true);
    const name=decoder.decode(zip.subarray(position+30,position+30+nameLength)),start=position+30+nameLength+extra;
    const destination=path.resolve(temporary,name);assert.ok(destination.startsWith(path.resolve(temporary)+path.sep));
    await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,zip.subarray(start,start+size));position=start+size;count++;
  }assert.equal(count,kit.files.length);
  const example=path.join(temporary,'devtoolspace-plugin-devkit/examples/react-typescript');
  await npm('install '+(process.argv.includes('--online')?'':'--offline ')+'--ignore-scripts --no-audit --no-fund',example);
  await npm('run build',example);
  const files={};for(const name of await readdir(path.join(example,'dist')))files[name]=await readFile(path.join(example,'dist',name),'utf8');
  const pack=parsePluginFolder(files,Object.keys(CORE_PERMISSIONS));assert.ok(pack.views[0].js.length<400000);assert.ok(pack.manifest.icon);
  assert.ok(!pack.views[0].js.includes(root));
  await writeFile(path.join(out,'react-example.plugin.json'),JSON.stringify(pack));
  const dom=new JSDOM(files['index.html'],{runScripts:'outside-only',pretendToBeVisual:true});const copied=[];
  // jsdom omits this browser API; real supported WebViews provide it.
  dom.window.TextEncoder=globalThis.TextEncoder;
  dom.window.devtoolspace={storage:{get:async()=>undefined,set:async()=>undefined},ui:{copyText:async text=>{copied.push(text);},openWindow:async()=>undefined}};
  try{
    dom.window.eval(files['plugin.js']);
    for(let i=0;i<100&&!dom.window.document.querySelector('textarea:not(:disabled)');i++)await new Promise(r=>setTimeout(r,20));
    assert.ok(dom.window.document.querySelector('textarea:not(:disabled)'));
    [...dom.window.document.querySelectorAll('button')].find(button=>button.textContent==='Copy').click();
    await new Promise(r=>setTimeout(r,20));assert.deepEqual(copied,['python -m PyInstaller --onefile app.py']);
    assert.ok(dom.window.document.querySelector('.select-control'));
  }finally{dom.window.close();}
  let watchLog='';const watcher=spawn(process.execPath,['build.mjs','--watch'],{cwd:example,windowsHide:true});
  watcher.stdout.on('data',data=>{watchLog+=data;});watcher.stderr.on('data',data=>{watchLog+=data;});
  const until=async(check)=>{for(let i=0;i<200;i++){if(await check())return;await new Promise(r=>setTimeout(r,50));}throw new Error('Watch test timed out: '+watchLog);};
  try{
    await until(()=>watchLog.includes('Watching source files'));
    const map=JSON.parse(await readFile(path.join(example,'dist/plugin.js.map'),'utf8'));assert.ok(map.sources.some(source=>source.includes('main.tsx')));assert.ok(map.sourcesContent.some(source=>source?.includes('React Command Notes')));
    const entry=path.join(example,'src/main.tsx'),original=await readFile(entry,'utf8');
    await writeFile(entry,original.replace('React Command Notes','Watch rebuilt'));
    await until(async()=> (await readFile(path.join(example,'dist/plugin.js'),'utf8').catch(()=>'' )).includes('Watch rebuilt'));
    await writeFile(entry,original+'\nconst broken = <');await until(()=>watchLog.includes('Build failed'));
    await writeFile(entry,original);await until(async()=> (await readFile(path.join(example,'dist/plugin.js'),'utf8').catch(()=>'' )).includes('React Command Notes'));
  }finally{watcher.kill();await new Promise(resolve=>watcher.once('close',resolve));await writeFile(path.join(out,'watch.log'),watchLog);}
  const report={result:'passed',files:count,sdkVersion:kit.sdkVersion,checks:['Actual ZIP extracted away from the repository','React example installs its local SDK and checks types','Standalone build has no application source dependency','Built plugin imports with its custom SVG and runs its copy action','Development watcher rebuilds TSX, emits source maps, reports syntax errors and recovers after repair']};
  await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{assert.equal(path.dirname(path.resolve(temporary)),path.resolve(tmpdir()));await rm(temporary,{recursive:true,force:true,maxRetries:3});}
