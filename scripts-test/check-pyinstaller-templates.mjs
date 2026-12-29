import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/pyinstaller-templates');await mkdir(out,{recursive:true});
const pack=JSON.parse(await readFile(path.join(root,'plugins/pyinstaller/plugin.generated.json'),'utf8'));
const storage=new Map(),exports=[];let importText='',failSave=false;
const key='pyinstaller.templates.v1';
const sdk={context:{get:async()=>({apiVersion:1,plugin:{id:pack.manifest.id,name:pack.manifest.name,version:pack.manifest.version},permissions:['storage','ui.dialogs','ui.clipboard','workspace.read','workspace.write'],currentProjectId:null,currentFlowId:null,theme:{}})},storage:{get:async k=>structuredClone(storage.get(k)),set:async(k,value)=>{if(k===key&&failSave)throw Error('Simulated template save failure');storage.set(k,structuredClone(value));}},workspace:{listProjects:async()=>[]},ui:{readText:async()=>({path:'templates.json',contents:importText}),saveText:async(text,filename)=>{exports.push({text,filename});return filename;},openSettings:async()=>{},pickPath:async()=>null,copyText:async()=>{}}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let dom,doc;
async function until(check){for(let i=0;i<150;i++){if(check())return;await sleep(20);}throw Error('Timed out: '+String(check)+'\n'+doc.body.textContent.slice(-1600));}
const button=(text,scope=doc)=>{const value=[...scope.querySelectorAll('button')].find(el=>el.textContent.trim()===text);assert.ok(value,'Missing button: '+text);return value;};
const label=(text,scope=doc)=>{const value=[...scope.querySelectorAll('[aria-label]')].find(el=>el.getAttribute('aria-label')===text);assert.ok(value,'Missing label: '+text);return value;};
async function click(el){el.click();await sleep(30);}
async function set(el,value){const proto=el.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:dom.window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new dom.window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));await sleep(25);}
async function mount(){dom=new JSDOM(pack.views[0].html,{runScripts:'outside-only',pretendToBeVisual:true});doc=dom.window.document;Object.assign(dom.window,{structuredClone,TextEncoder,TextDecoder});dom.window.devtoolspace=sdk;dom.window.eval(pack.views[0].js);await until(()=>doc.querySelector('.pyinstaller-app')&&[...doc.querySelectorAll('button')].some(b=>b.textContent==='参数模板'&&!b.disabled));}
const checks=[];
try{
  await mount();await click(button('＋ 添加入口文件'));await set(label('入口文件 1'),'PRIVATE_ENTRY.py');await set(label('工作目录'),'PRIVATE_CWD');await set(label('程序名称'),'PRIVATE_NAME');await set(label('打包方式'),'onefile');
  await click(button('参数模板'));let modal=label('参数模板');await click(button('当前参数另存为模板',modal));modal=label('保存为参数模板');await set(label('模板名称',modal),'常用单文件');
  const name=label('保存参数 --name',modal);assert.equal(name.checked,true);await click(name);assert.equal(label('保存入口脚本 / SPEC',modal).checked,false);assert.equal(label('保存工作目录',modal).checked,false);
  await click([...modal.querySelectorAll('label')].find(el=>el.textContent.trim()==='设为默认模板').querySelector('input'));
  failSave=true;await click(button('保存模板',modal));await until(()=>modal.textContent.includes('Simulated template save failure'));assert.equal(storage.has(key),false);assert.equal(label('模板名称',modal).value,'常用单文件');
  failSave=false;await click(button('保存模板',modal));await until(()=>storage.get(key)?.templates.length===1);const first=storage.get(key).templates[0];assert.equal(storage.get(key).defaultId,first.id);assert.doesNotMatch(JSON.stringify(first),/PRIVATE_/);
  checks.push('Selective template capture omits project-specific fields; save failure preserves the editor and retry stores one template');
  await click(button('关闭',label('参数模板')));await click(label('新建构建配置'));modal=doc.querySelector('[role=dialog][aria-label="新建构建配置"]');assert.ok(modal);assert.equal(label('新建配置使用模板',modal).value,first.id);await click(button('新建',modal));assert.equal(label('打包方式').value,'onefile');assert.equal(label('程序名称').value,'');
  await click(button('＋ 添加入口文件'));await set(label('入口文件 1'),'keep-entry.py');await set(label('程序名称'),'TemporaryName');await set(label('打包方式'),'onedir');
  await click(button('参数模板'));modal=label('参数模板');await click(button('载入',modal));await click(button('载入模板',label('载入模板「常用单文件」？')));assert.equal(label('打包方式').value,'onefile');assert.equal(label('程序名称').value,'TemporaryName');assert.equal(label('入口文件 1').value,'keep-entry.py');
  await set(label('打包方式'),'onedir');assert.equal(label('打包方式').value,'onedir');assert.equal(first.values.options.onefile,true);
  checks.push('New configurations use the selected default, while loading overlays only saved fields and remains editable');
  await click(button('参数模板'));modal=label('参数模板');await click(button('用当前参数更新',modal));modal=label('编辑参数模板：常用单文件');await click(button('保存模板',modal));await until(()=>storage.get(key).templates[0].values.options.onefile===null);
  modal=label('参数模板');await click(button('复制',modal));await until(()=>storage.get(key).templates.length===2);await click(button('导出模板',modal));assert.equal(exports.at(-1).filename,'pyinstaller-templates.json');const exported=exports.at(-1).text;
  importText='{"schemaVersion":2}';await click(button('导入模板',modal));assert.equal(storage.get(key).templates.length,2);assert.ok(modal.querySelector('[role=alert]'));
  importText=exported;await click(button('导入模板',modal));await until(()=>storage.get(key).templates.length===4);assert.equal(storage.get(key).defaultId,first.id);assert.equal(new Set(storage.get(key).templates.map(t=>t.id)).size,4);
  const copy=storage.get(key).templates.find(t=>t.id!==first.id);await click(label('删除模板 '+copy.name,modal));await click(button('删除',label('删除模板「'+copy.name+'」？')));await until(()=>storage.get(key).templates.length===3);assert.equal(storage.get(key).defaultId,first.id);
  checks.push('Current parameters can update a template; copy/import create independent IDs, invalid JSON is rejected, and delete does not clear unrelated defaults');
  await click(button('关闭',label('参数模板')));await sleep(550);const draft=structuredClone(storage.get('pyinstaller.config'));assert.equal(draft.inputs[0],'keep-entry.py');dom.window.close();
  await mount();assert.equal(label('入口文件 1').value,'keep-entry.py');assert.equal(label('程序名称').value,'TemporaryName');dom.window.close();
  storage.delete('pyinstaller.config');await mount();assert.equal(doc.querySelectorAll('input[aria-label^="入口文件 "]').length,0);assert.equal(label('打包方式').value,'onedir');await click(button('参数模板'));assert.equal(label('参数模板').querySelectorAll('.pi-template-card').length,3);
  checks.push('Private templates survive reload; existing drafts win on startup and a default template is used when no draft exists');
  const report={result:'passed',environment:'Built standalone plugin in jsdom; host SDK storage/dialog calls stubbed; no process execution',checks};await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{dom?.window.close();}
