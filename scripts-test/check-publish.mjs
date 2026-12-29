import path from 'node:path';
import {homedir} from 'node:os';
import {readdir,readFile,mkdir,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';

const root=path.resolve(import.meta.dirname,'..');
const skipped=new Set(['.git','.idea','node_modules','target','dist','dist-ssr','artifacts','plugin-tools','gen','.runtime','.temp','.cache','.vite']);
const extensions=new Set(['.ts','.tsx','.js','.jsx','.mjs','.json','.md','.html','.rs','.toml','.ps1','.sh','.yml','.yaml','.txt','.css']);
const failures=[],samples=[];let count=0;
const genericUsers=new Set(['user','username','demo','example','test','me','<user>','<username>']);
const portable=value=>value.replace(/\\+/g,'/').toLowerCase();
const localRoots=[root,homedir()].map(portable).filter(value=>value.length>3);
async function scan(directory){
 for(const entry of await readdir(directory,{withFileTypes:true})){
  if(skipped.has(entry.name))continue;
  const file=path.join(directory,entry.name),relative=path.relative(root,file).replaceAll('\\','/');
  if(entry.isSymbolicLink()){failures.push({file:relative,reason:'Source tree contains a symbolic link; review before publishing.'});continue;}
  if(entry.isDirectory()){await scan(file);continue;}
  if(!extensions.has(path.extname(entry.name))&&entry.name!=='.gitignore')continue;
  count++;const text=await readFile(file,'utf8'),normalized=portable(text);
  if(localRoots.some(value=>normalized.includes(value)))failures.push({file:relative,reason:'Contains this machine’s checkout or home directory.'});
  for(const match of normalized.matchAll(/(?:[a-z]:\/users\/|\/users\/|\/home\/)([^/\s"'<>]+)/g)){
   if(!genericUsers.has(match[1]))failures.push({file:relative,reason:'Contains a non-example user home path.'});
  }
  const obsolete=/scripts\/(?:check-[\w-]+|browser-path|tauri-asset-csp)\.mjs/.test(text);
  if(obsolete)failures.push({file:relative,reason:'References a test helper in the old scripts directory.'});
  if(/(?:[a-z]:[\\/]|\/home\/|\/usr\/bin\/|\/bin\/)/i.test(text)&&!relative.endsWith('.lock'))samples.push(relative);
 }
}
await scan(root);
for(const entry of await readdir(path.join(root,'scripts'))){if(!/^(?:build-[\w-]+|watch-plugin)\.mjs$/.test(entry))failures.push({file:'scripts/'+entry,reason:'Only build and build-watcher scripts belong here.'});}
const tracked=spawnSync('git',['ls-files','-z','--cached'],{cwd:root,encoding:'utf8',windowsHide:true});
let historyHasArtifacts=false;
if(tracked.status===0){
 for(const file of tracked.stdout.split('\0').filter(Boolean))if(/^(?:artifacts|node_modules|target|dist|plugin-tools|\.runtime)\//.test(file))failures.push({file,reason:'Generated or runtime files are still tracked by Git.'});
 const history=spawnSync('git',['rev-list','--all','--','artifacts'],{cwd:root,encoding:'utf8',windowsHide:true});
 historyHasArtifacts=history.status===0&&Boolean(history.stdout.trim());
}
const report={result:failures.length?'failed':'passed',scannedTextFiles:count,failures,absolutePathExamplesAndSystemPaths:samples,gitIndexChecked:tracked.status===0,historyHasArtifacts,note:'Checks the current source tree/index, not all past commits. Generic path fixtures and system executable paths are intentional. No file contents or credentials are included in this report.'};
await mkdir(path.join(root,'artifacts/publish'),{recursive:true});await writeFile(path.join(root,'artifacts/publish/report.json'),JSON.stringify(report,null,2)+'\n');
console.log(`Publish source check: ${report.result}; ${count} text files; ${failures.length} issues.`);
if(historyHasArtifacts)console.log('Previous Git commits still contain artifacts. Removing them from the index does not rewrite history; review history before making it public.');
for(const failure of failures)console.error(failure.file+': '+failure.reason);
if(failures.length)process.exitCode=1;
