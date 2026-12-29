import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import kit from '../src/plugins/devkit.generated.json' with { type: 'json' };
import { parsePluginFolder, pluginFolderFiles } from '../src/plugin-sdk/folder.ts';
import { parsePluginPackage } from '../src/plugin-sdk/package.ts';
import { CORE_PERMISSIONS } from '../src/plugin-sdk/permissions.ts';
import { pluginIconSvg } from '../src/plugin-sdk/icon.ts';
import { zipFiles } from '../src/utils/archive.ts';
import {createTranslator,type PluginI18nOptions} from '../src/plugin-sdk/i18n.ts';
const permissions = Object.keys(CORE_PERMISSIONS);
const files = Object.fromEntries(kit.files.map(file => [file.path, file.content]));
function htmlExample() { return Object.fromEntries(kit.files.filter(f => f.path.startsWith('examples/html-javascript/')).map(f => [f.path.slice('examples/html-javascript/'.length), f.content])); }

test('bundled kit contains the actual SDK, bilingual guides, standalone examples and versioned metadata', () => {
  const sdk = JSON.parse(files['sdk/package.json']);
  assert.equal(kit.sdkVersion,sdk.version);assert.equal(kit.pluginApiVersion,1);
  for(const file of kit.files.filter(f => f.path.startsWith('sdk/')))assert.equal(file.content,readFileSync(new URL('../plugin-tools/'+file.path.slice(4),import.meta.url),'utf8'),file.path);
  for(const name of ['sdk/index.d.ts','sdk/ui/Select.js','sdk/ui/select.css','docs/README.en.md','docs/README.zh-CN.md','compatibility.json','examples/react-typescript/build.mjs'])assert.ok(files[name],name);
  for(const language of ['en','zh-CN'])assert.equal(files[`docs/README.${language}.md`],readFileSync(new URL(`../resources/plugin-devkit/docs/README.${language}.md`,import.meta.url),'utf8'));
  assert.deepEqual(JSON.parse(files['permissions.json']).map((p:{name:string})=>p.name).sort(),permissions.sort());
  const react=JSON.parse(files['examples/react-typescript/package.json']);assert.equal(react.dependencies['@devtoolspace/plugin-sdk'],'file:../../sdk');
  assert.ok(kit.files.every(f=>!f.path.includes('node_modules')&&!f.path.includes('plugins.json')&&!f.path.includes('..')));
  const zip=zipFiles(kit.files);assert.equal(new DataView(zip.buffer).getUint32(0,true),0x04034b50);
});

test('HTML example imports, preserves its icon through folder and legacy-package round trips, and needs no build', () => {
  const pack=parsePluginFolder(htmlExample(),permissions);assert.equal(pack.manifest.id,'example.command-notes');
  assert.match(pack.manifest.icon!,/<svg/);assert.deepEqual(parsePluginFolder(pluginFolderFiles(pack),permissions),pack);
  assert.deepEqual(parsePluginPackage(JSON.stringify(pack),permissions),pack);
  const exported=pluginFolderFiles(pack);assert.equal(JSON.parse(exported['manifest.json']).icon,'icon.svg');assert.equal(exported['icon.svg'],pack.manifest.icon);
});

test('optional SVG icons fall back safely and cannot read outside the declared directory', () => {
  assert.equal(pluginIconSvg(undefined),undefined);assert.equal(pluginIconSvg('<svg onload="alert(1)"></svg>'),undefined);
  assert.equal(pluginIconSvg('<!-- exported artwork --><svg viewBox="0 0 24 24"><!-- shape --><path d="M1 1h2"/></svg>'),'<svg viewBox="0 0 24 24"><path d="M1 1h2"/></svg>');
  for(const bad of ['<svg><script>alert(1)</script></svg>','<svg><image href="https://example.test/a.svg"/></svg>','<svg><foreignObject>bad</foreignObject></svg>','<!DOCTYPE svg><svg/>','<svg>'+ 'x'.repeat(65536)+'</svg>'])assert.equal(pluginIconSvg(bad),undefined);
  const source=htmlExample(),manifest=JSON.parse(source['manifest.json']);
  delete manifest.icon;source['manifest.json']=JSON.stringify(manifest);assert.equal(parsePluginFolder(source,permissions).manifest.icon,undefined);
  manifest.icon='../outside.svg';source['manifest.json']=JSON.stringify(manifest);assert.throws(()=>parsePluginFolder(source,permissions),/相对路径/);
  manifest.icon='icon.svg';source['manifest.json']=JSON.stringify(manifest);source['icon.svg']='<svg onload="bad()"></svg>';assert.equal(parsePluginFolder(source,permissions).manifest.icon,undefined);
});

test('standalone HTML example uses only its supplied bridge and handles denied calls',async()=>{
  const source=htmlExample(),dom=new JSDOM(source['index.html']);const copied:string[]=[],stored:unknown[]=[],windows:string[]=[];
  const sdk={storage:{get:async()=> 'echo saved',set:async(...args:unknown[])=>{stored.push(args);}},ui:{copyText:async(text:string)=>{copied.push(text);},openWindow:async(view:string)=>{windows.push(view);}}};
  Object.assign(dom.window,{devtoolspace:sdk});
  try{
    await new Function('window','document','return (async()=>{'+parsePluginFolder(source,permissions).views[0].js+'\n})()')(dom.window,dom.window.document);
    const command=dom.window.document.querySelector('textarea')!;assert.equal(command.value,'echo saved');assert.equal(command.disabled,false);
    const click=async(id:string)=>{dom.window.document.getElementById(id)!.click();await new Promise(r=>setTimeout(r,0));};
    await click('copy');assert.deepEqual(copied,['echo saved']);await click('save');assert.deepEqual(stored,[['command','echo saved']]);
    await click('window');assert.deepEqual(windows,['main']);
    sdk.ui.copyText=async()=>{throw new Error('Permission denied');};await click('copy');assert.equal(dom.window.document.getElementById('status')!.textContent,'Permission denied');assert.equal(dom.window.document.querySelector<HTMLButtonElement>('#copy')!.disabled,false);
  }finally{dom.window.close();}
});

test('HTML localization example follows host changes and preserves the user draft',async()=>{
 const source=htmlExample(),dom=new JSDOM(source['index.html']);let id='zh-CN';const listeners=new Set<()=>void>();const locale=()=>({id,name:id,nativeName:id,direction:'ltr' as const});
 const sdk={storage:{get:async()=>null,set:async()=>{}},ui:{copyText:async()=>{},openWindow:async()=>{}},i18n:{getLocale:locale,onLocaleChange:(fn:()=>void)=>{listeners.add(fn);return()=>listeners.delete(fn);},createTranslator:(options:PluginI18nOptions)=>createTranslator(options,{getLocale:locale,onLocaleChange:fn=>{const notify=()=>fn(locale());listeners.add(notify);return()=>{listeners.delete(notify);};}})}};
 Object.assign(dom.window,{devtoolspace:sdk});try{
  await new Function('window','document','return (async()=>{'+parsePluginFolder(source,permissions).views[0].js+'\n})()')(dom.window,dom.window.document);
  assert.equal(dom.window.document.querySelector('h2')!.textContent,'命令便笺');const input=dom.window.document.querySelector('textarea')!;input.value='Keep this input';id='en-US';for(const notify of listeners)notify();assert.equal(dom.window.document.querySelector('h2')!.textContent,'Command Notes');assert.equal(input.value,'Keep this input');dom.window.dispatchEvent(new dom.window.Event('pagehide'));assert.equal(listeners.size,0);
 }finally{dom.window.close();}
});
