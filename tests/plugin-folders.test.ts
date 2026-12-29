import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {parsePluginFolder,pluginFolderFiles} from '../src/plugin-sdk/folder.ts';
import {CORE_PERMISSIONS} from '../src/plugin-sdk/permissions.ts';
import {storageProbe,pyinstaller} from './fixtures/plugin-packages.ts';
import {JSDOM} from 'jsdom';
import {sanitizeInformation,markdownContent} from '../src/utils/information-content.ts';
const permissions=Object.keys(CORE_PERMISSIONS);
test('source and compiled plugin folders keep metadata, permissions, markup and scripts separate',()=>{
 for(const directory of ['pyinstaller/dist']){
  const root=new URL('../plugins/'+directory+'/',import.meta.url),files:Record<string,string>={};
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8'));assert.ok(!('permissions'in manifest));
  const paths=['manifest.json','permissions.json',...(manifest.icon?[manifest.icon]:[]),...manifest.views.flatMap((v:any)=>[v.html,...v.css,...v.js])];
  for(const path of paths)files[path]=readFileSync(new URL(path,root),'utf8');
  const pack=parsePluginFolder(files,permissions);assert.ok(pack.views[0].js.length);assert.ok(!pack.manifest.permissions.some(p=>p.name.startsWith('backend.')));
 }
});
test('folder export round trips without embedding permissions or code in the manifest',()=>{
 for(const pack of [storageProbe,pyinstaller]){const files=pluginFolderFiles(pack);const metadata=JSON.parse(files['manifest.json']);assert.ok(!metadata.permissions);assert.ok(!metadata.views[0].js.includes(pack.views[0].js));assert.deepEqual(parsePluginFolder(files,permissions),pack);}
});
test('missing files, traversal, merged permissions and retired capabilities are rejected',()=>{
 const files=pluginFolderFiles(storageProbe),metadata=JSON.parse(files['manifest.json']);delete files[metadata.views[0].js[0]];assert.throws(()=>parsePluginFolder(files,permissions),/不存在/);
 const changed=pluginFolderFiles(storageProbe);metadata.views[0].js=['../outside.js'];changed['manifest.json']=JSON.stringify(metadata);assert.throws(()=>parsePluginFolder(changed,permissions),/相对路径/);
 metadata.permissions=[];changed['manifest.json']=JSON.stringify(metadata);assert.throws(()=>parsePluginFolder(changed,permissions),/单独/);
 const denied=pluginFolderFiles(storageProbe);denied['permissions.json']='[{"name":"backend.execute","reason":""}]';assert.throws(()=>parsePluginFolder(denied,permissions),/不支持/);
});
test('information HTML and Markdown retain content while rejecting executable markup',()=>{
 const dom=new JSDOM('');const old=globalThis.DOMParser;globalThis.DOMParser=dom.window.DOMParser;
 try{const clean=sanitizeInformation('<script>alert(1)</script><p onclick="bad()">Hello</p><img src="javascript:bad()" onerror="bad()"><a href="javascript:bad()">bad</a><table><tr><td>good</td></tr></table>');assert.ok(clean.includes('<p>Hello</p>'));assert.ok(clean.includes('<td>good</td>'));assert.doesNotMatch(clean,/script|onclick|onerror|javascript:/i);assert.match(sanitizeInformation(markdownContent('# 标题\n\n**正文**\n- 内容\n```js\n<code>\n```')),/<h1>标题<\/h1>/);}finally{globalThis.DOMParser=old;dom.window.close();}
});
