import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile,readdir,mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {tmpdir} from 'node:os';
import {browserPath} from '../scripts-test/browser-path.mjs';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));

test('application sources and scripts do not reach sibling communication docs or the original checkout',async()=>{
 const failures:string[]=[];
 async function scan(folder:string){for(const entry of await readdir(folder,{withFileTypes:true})){
  if(['target','dist','gen','node_modules'].includes(entry.name))continue;
  const file=path.join(folder,entry.name);if(entry.isDirectory())await scan(file);else if(/\.(?:mjs|ts|tsx|rs|toml)$/.test(entry.name)&&!entry.name.endsWith('.generated.json')){
   const text=await readFile(file,'utf8');
   if(/(?:\.\.\/)+docs(?:\/|\b)/.test(text)||/(?:[A-Za-z]:[\\/])gptProject[\\/]/i.test(text))failures.push(path.relative(root,file));
   // Relative module imports may use any internal hierarchy, but cannot leave the application.
   if(/\.(?:mjs|ts|tsx)$/.test(file))for(const match of text.matchAll(/(?:from\s*|import\s*\()\s*['"](\.[^'"]+)['"]/g)){
    const target=path.resolve(path.dirname(file),match[1]);if(!target.startsWith(root+path.sep))failures.push(path.relative(root,file)+' → '+match[1]);
   }
  }
 }}
 for(const directory of ['src','scripts','scripts-test','src-tauri','plugins'])await scan(path.join(root,directory));assert.deepEqual(failures,[]);
});

test('optional Cargo configuration uses a relocatable target directory',async()=>{
 const file=path.join(root,'.cargo/config.toml');let text:string;
 try{text=await readFile(file,'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
 const target=/^target-dir\s*=\s*"([^"]+)"/m.exec(text)?.[1];assert.ok(!target||!path.isAbsolute(target));
});

test('browser lookup supports an explicit path and clear missing-dependency errors',async()=>{
 const temporary=await mkdtemp(path.join(tmpdir(),'dts-browser-path-'));
 try{await mkdir(path.join(temporary,'browser'));const file=path.join(temporary,'browser','custom-browser');await writeFile(file,'test fixture');assert.equal(browserPath({DTS_TEST_BROWSER:file,PATH:''}),file);assert.throws(()=>browserPath({PATH:''},'linux'),/DTS_TEST_BROWSER/);}
 finally{assert.equal(path.dirname(temporary),path.resolve(tmpdir()));await rm(temporary,{recursive:true,force:true});}
});
