import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {zipFiles,readZip} from '../src/utils/archive.ts';
import {pluginFolderFiles} from '../src/plugin-sdk/folder.ts';
import {CORE_PERMISSIONS} from '../src/plugin-sdk/permissions.ts';
import {parsePluginImport,parsePluginJson} from '../src/plugins/import-package.ts';
import type {PluginPackage} from '../src/plugin-sdk/types.ts';
const permissions=Object.keys(CORE_PERMISSIONS),encoder=new TextEncoder();
function pack(id='test.zip'):PluginPackage{return {schemaVersion:1,manifest:{id,name:'ZIP test',version:'1.0.0',apiVersion:1,author:'',description:'',permissions:[{name:'ui.navigation',reason:'Tool entry'}],contributes:{navigation:[{id:'tools',title:'ZIP test',view:'main'}],project:[],toolbar:[],step:[]}},views:[{id:'main',title:'ZIP test',html:'<p>中文</p>',css:'p{color:red}',js:'window.example=1;'}]};}
const entries=(plugin:PluginPackage,prefix='')=>Object.entries(pluginFolderFiles(plugin)).map(([path,content])=>({path:prefix+path,content}));
function singleDeflate(path:string,content:string){
 const stored=zipFiles([{path,content}]),v=new DataView(stored.buffer),oldEnd=stored.length-22,central=v.getUint32(oldEnd+16,true),start=30+v.getUint16(26,true);
 const payload=deflateRawSync(encoder.encode(content)),local=stored.slice(0,start),directory=stored.slice(central,oldEnd),end=stored.slice(oldEnd);
 const l=new DataView(local.buffer),d=new DataView(directory.buffer),e=new DataView(end.buffer);
 l.setUint16(8,8,true);l.setUint32(18,payload.length,true);d.setUint16(10,8,true);d.setUint32(20,payload.length,true);e.setUint32(16,local.length+payload.length,true);
 return new Uint8Array(Buffer.concat([local,payload,directory,end]));
}
test('single and batch plugin exports import with identical code, icon and declared permissions',async()=>{
 const first=pack(),second=pack('test.second');first.manifest.icon='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>';
 for(const [plugins,prefix] of [[[first],''],[[first],'enclosing/'],[[first,second],'backup/']] as const){
  const zip=zipFiles(plugins.flatMap(p=>entries(p,prefix+(plugins.length>1?p.manifest.id+'/':''))));
  const result=await parsePluginImport(zip,'plugins.zip',permissions);assert.deepEqual(result,plugins);
  assert.ok(!('grants' in result[0]));
 }
});
test('compatible JSON single/batch packages and UTF-8 BOM remain accepted',async()=>{
 const first=pack(),second=pack('test.second');assert.deepEqual(parsePluginJson('\uFEFF'+JSON.stringify(first),permissions),[first]);
 assert.deepEqual(await parsePluginImport(encoder.encode(JSON.stringify([first,second])),'plugins.json',permissions),[first,second]);
 assert.throws(()=>parsePluginJson(JSON.stringify([first,first]),permissions),/unique/);
 assert.throws(()=>parsePluginJson('[]',permissions),/1–16/);assert.throws(()=>parsePluginJson('echo test',permissions),/valid JSON/);
});
test('Deflate expansion is supported and corruption, forged sizes and unsupported modes are rejected',async()=>{
 const content='中文 '+ 'test'.repeat(1000),zip=singleDeflate('text.txt',content),result=await readZip(zip);assert.equal(new TextDecoder().decode(result['text.txt']),content);
 const badCRC=zip.slice(),v=new DataView(badCRC.buffer),end=badCRC.length-22,central=v.getUint32(end+16,true);v.setUint32(central+16,0,true);v.setUint32(14,0,true);await assert.rejects(readZip(badCRC),/damaged/);
 const badSize=zip.slice(),s=new DataView(badSize.buffer);s.setUint32(central+24,1,true);s.setUint32(22,1,true);await assert.rejects(readZip(badSize),/damaged/);
 const encrypted=zip.slice(),f=new DataView(encrypted.buffer);f.setUint16(central+8,0x801,true);await assert.rejects(readZip(encrypted),/unencrypted/);
 const bomb=zip.slice(),b=new DataView(bomb.buffer);b.setUint32(central+24,17*1024*1024,true);await assert.rejects(readZip(bomb),/size/);
 await assert.rejects(readZip(zip.slice(0,-1)),/damaged/);
});
test('ZIP traversal, duplicate aliases, links and mismatched local paths are rejected',async()=>{
 const zip=zipFiles([{path:'safe.txt',content:'x'}]),view=new DataView(zip.buffer),central=view.getUint32(zip.length-6,true);
 const unsafe=zip.slice();unsafe.set(encoder.encode('../x.txt'),30);unsafe.set(encoder.encode('../x.txt'),central+46);await assert.rejects(readZip(unsafe),/unsafe/);
 const duplicate=zipFiles([{path:'A.txt',content:'a'},{path:'a.txt',content:'b'}]);await assert.rejects(readZip(duplicate),/duplicate/);
 const link=zip.slice();new DataView(link.buffer).setUint32(central+38,(0o120777<<16)>>>0,true);await assert.rejects(readZip(link),/links/);
 const mismatch=zip.slice();mismatch[30]=88;await assert.rejects(readZip(mismatch),/damaged/);
});
test('non-plugin ZIP, missing assets, nested roots, duplicate IDs and invalid batch members fail before installation',async()=>{
 await assert.rejects(parsePluginImport(zipFiles([{path:'readme.txt',content:'hi'}]),'x.zip',permissions),/manifest/);
 const files=entries(pack(),'first/');await assert.rejects(parsePluginImport(zipFiles(files.filter(f=>!f.path.endsWith('main.js'))),'x.zip',permissions),/不存在/);
 await assert.rejects(parsePluginImport(zipFiles([...entries(pack()),...entries(pack('test.nested'),'dist/')]),'x.zip',permissions),/nested/);
 await assert.rejects(parsePluginImport(zipFiles([...entries(pack(),'a/'),...entries(pack(),'b/')]),'x.zip',permissions),/unique/);
 const bad=entries(pack('test.bad'),'bad/');bad.find(f=>f.path.endsWith('permissions.json'))!.content='[{"name":"backend.execute"}]';
 await assert.rejects(parsePluginImport(zipFiles([...entries(pack(),'valid/'),...bad]),'x.zip',permissions),/不支持/);
});
