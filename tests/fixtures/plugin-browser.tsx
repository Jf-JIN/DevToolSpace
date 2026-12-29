import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PluginFrame } from '../../src/plugins/PluginFrame';
import { pyinstaller, nuitka, cryptoTools, storageProbe } from './plugin-packages';
import { host } from './pyinstaller-ui';
import { suppressDefaultContextMenu } from '../../src/utils/context-menu';
import {selectLanguage,getLanguageSnapshot} from '../../src/i18n';
const requested = new URLSearchParams(location.search).get('plugin') ?? 'pyinstaller';
if(requested==='crypto-tools')selectLanguage('zh-CN');
const pack=requested==='crypto-tools'?cryptoTools:requested==='nuitka'?nuitka:pyinstaller;
const temporarySecrets=new Map<string,string>();
const testHost = host(pack.manifest.permissions.map(p=>p.name),pack,{locale:getLanguageSnapshot,notify:message=>{if(message==='test-locale-en')selectLanguage('en-US');if(message==='test-locale-zh')selectLanguage('zh-CN');},...(requested==='crypto-tools'?{secrets:{get:async(id:string,key:string)=>temporarySecrets.get(id+'/'+key)??null,set:async(id:string,key:string,value:string)=>{temporarySecrets.set(id+'/'+key,value);},remove:async(id:string,key:string)=>{temporarySecrets.delete(id+'/'+key);}}}:{})}); const client = testHost.service.createClient(pack.manifest.id);
const base = requested === 'storage-probe' ? storageProbe.views[0] : pack.views[0];
const appSelector=requested==='crypto-tools'?'.crypto-tools':requested==='storage-probe'?'#note':requested==='nuitka'?'.nuitka-app':'.pyinstaller-app';
const probe = `
const waitFor = async get => { for (let n = 0; n < 600; n++) { const value = get(); if (value) return value; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('Plugin check did not complete: '+String(get)+'; '+(document.querySelector('[role=alert]')?.textContent??'')); };
await waitFor(() => document.querySelector(${JSON.stringify(appSelector)}));
${['storage-probe','crypto-tools'].includes(requested)?'':`await waitFor(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='↓ 导入命令'&&!b.disabled));`}
const menu = new MouseEvent('contextmenu', { cancelable: true, bubbles: true }); document.body.dispatchEvent(menu);
let isolated = false; try { void parent.document.body; } catch { isolated = true; }
let interactive = false;
${requested === 'crypto-tools' ? `
await new Promise(r=>setTimeout(r,150));
const click=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text).click();
const set=(el,value)=>{Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));};
const result=()=>document.querySelector('[aria-label="计算结果"]').value;
set(document.querySelector('section textarea'),'abc');await new Promise(r=>setTimeout(r,40));click('计算摘要');
await waitFor(()=>result()==='ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
const transfer=new DataTransfer();transfer.items.add(new File(['abc'],'a.txt'));document.querySelector('input[type=file]').files=transfer.files;document.querySelector('input[type=file]').dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,30));click('计算文件摘要');
await waitFor(()=>result().includes('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')&&result().includes('a.txt'));
click('Argon2');await new Promise(r=>setTimeout(r,30));set(document.querySelector('input[type=password]'),'test-password');set(document.querySelector('input[aria-label="迭代次数"]'),'20');await new Promise(r=>setTimeout(r,30));click('计算 Argon2');await waitFor(()=>document.querySelector('.compute-status'));click('取消计算');await waitFor(()=>!document.querySelector('.compute-status'));
click('随机数');await new Promise(r=>setTimeout(r,30));click('生成');await waitFor(()=>/^[a-f0-9-]{36}$/.test(result()));click('复制');await new Promise(r=>setTimeout(r,30));
click('HMAC');await new Promise(r=>setTimeout(r,30));set([...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('HMAC 独立密钥')).querySelector('input'),'browser-test-key');await new Promise(r=>setTimeout(r,30));click('计算 HMAC');await waitFor(()=>/^[a-f0-9]{64}$/.test(result()));
click('将密钥保存为模板');await new Promise(r=>setTimeout(r,30));set([...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('模板名称')).querySelector('input'),'Browser template');await new Promise(r=>setTimeout(r,30));click('保存新模板');await waitFor(()=>[...document.querySelectorAll('option')].some(o=>o.textContent==='Browser template'));
const stored=await window.devtoolspace.storage.get('key-templates.v1');if(JSON.stringify(stored).includes('browser-test-key'))throw Error('Secret leaked into template metadata');
set([...document.querySelectorAll('label')].find(l=>l.textContent.startsWith('当前 HMAC 密钥')).querySelector('input'),'');await new Promise(r=>setTimeout(r,30));click('恢复密钥');await waitFor(()=>[...document.querySelectorAll('input')].some(i=>i.value==='browser-test-key'));
click('随机数');await new Promise(r=>setTimeout(r,30));
const retained=result();await window.devtoolspace.ui.notify('test-locale-en');await waitFor(()=>document.querySelector('h2')?.textContent==='Crypto and data tools');if(document.querySelector('[aria-label="Calculation result"]').value!==retained)throw Error('Locale switch reset the result');if(window.devtoolspace.i18n.getLocale().id!=='en-US')throw Error('SDK locale is stale');
await window.devtoolspace.ui.notify('test-locale-zh');await waitFor(()=>document.querySelector('h2')?.textContent==='加密与数据工具');
if(document.documentElement.scrollWidth>innerWidth)throw Error('Crypto Tools narrow panel overflow');
interactive=true;
` : requested === 'storage-probe' ? `document.getElementById('note').value = 'Browser integration'; document.getElementById('save').click(); await waitFor(() => document.getElementById('status').textContent === '已保存'); interactive = true;` : requested==='nuitka'?`
const click=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text).click();
const set=(name,value)=>{const el=document.querySelector('[aria-label="'+name+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));};
set('Python 可执行文件','C:/Python/python.exe');await new Promise(r=>setTimeout(r,30));set('入口文件','main.py');
await waitFor(()=>document.querySelector('[aria-label="Nuitka 命令"]').textContent.includes('main.py'));
click('精细配置');await waitFor(()=>document.querySelector('[aria-label="搜索 Nuitka 参数"]'));click('参数模板');await waitFor(()=>document.querySelector('[role=dialog][aria-label="参数模板"]'));click('当前参数另存为模板');await waitFor(()=>document.querySelector('[aria-label="模板名称"]'));
const bounds=document.querySelector('[role=dialog][aria-label="保存为参数模板"]').getBoundingClientRect();if(bounds.left<0||bounds.right>innerWidth+1||bounds.bottom>innerHeight+1||document.documentElement.scrollWidth>innerWidth)throw Error('Nuitka template overflow');
document.querySelector('[aria-label="关闭弹窗"]').click();await new Promise(r=>setTimeout(r,30));document.querySelector('[aria-label="关闭弹窗"]').click();interactive=true;
` : `
const set = (label, value) => { const el = document.querySelector('[aria-label="' + label + '"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
set('Python 可执行文件', 'C:/Python/python.exe');
await new Promise(resolve => setTimeout(resolve, 30));
[...document.querySelectorAll('button')].find(button => button.textContent.trim() === '＋ 添加入口文件').click();
await waitFor(() => document.querySelector('[aria-label="入口文件 1"]')); set('入口文件 1', 'main.py');
await waitFor(() => document.querySelector('[aria-label="PyInstaller 命令"]').textContent.includes('main.py'));
[...document.querySelectorAll('button')].find(button => button.textContent.trim() === '精细配置').click();
await waitFor(() => document.querySelector('[aria-label="搜索 PyInstaller 参数"]')); interactive = true;
`}
${['pyinstaller','nuitka'].includes(requested)?`
const languageClick=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text).click();
const originalCommand=document.querySelector('.pi-command').textContent;
await waitFor(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='参数模板'&&!b.disabled));languageClick('参数模板');await waitFor(()=>document.querySelector('[role=dialog][aria-label="参数模板"]'));languageClick('当前参数另存为模板');await waitFor(()=>document.querySelector('[aria-label="模板名称"]'));
const draftName=document.querySelector('[aria-label="模板名称"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(draftName,'我的 Template');draftName.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,30));
const checksBefore=[...document.querySelectorAll('[role=dialog] input[type=checkbox]')].map(e=>e.checked).join(',');
await window.devtoolspace.ui.notify('test-locale-en');await waitFor(()=>document.querySelector('[role=dialog][aria-label="Save as parameter template"]'));
if(document.querySelector('[aria-label="Template name"]').value!=='我的 Template')throw Error('Language switch replaced the user template name');
if([...document.querySelectorAll('[role=dialog] input[type=checkbox]')].map(e=>e.checked).join(',')!==checksBefore)throw Error('Language switch reset template selections');
if(document.querySelector('.pi-command').textContent!==originalCommand)throw Error('Language switch altered CLI data');
const chineseUI=[...document.querySelectorAll('button,.pi-field-label,[role=tab],summary')].filter(e=>e.getClientRects().length&&/[\u3400-\u9fff]/.test(e.textContent));if(chineseUI.length)throw Error('Untranslated English UI: '+chineseUI.slice(0,5).map(e=>e.textContent).join(' | '));
document.querySelector('[aria-label="Close dialog"]').click();await new Promise(r=>setTimeout(r,30));document.querySelector('[aria-label="Close dialog"]').click();
languageClick('↓ Import command');await waitFor(()=>document.querySelector('[aria-label="Command to import"]'));
const importSource=document.querySelector('[aria-label="Command to import"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(importSource,'echo retained-source');importSource.dispatchEvent(new Event('input',{bubbles:true}));await new Promise(r=>setTimeout(r,30));languageClick('Parse command');await waitFor(()=>document.querySelector('[role=alert]'));
if(/[\u3400-\u9fff]/.test(document.querySelector('[role=alert]').textContent))throw Error('Import diagnostic did not follow English language');
await window.devtoolspace.ui.notify('test-locale-zh');await waitFor(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='精细配置'));
await waitFor(()=>/[\u3400-\u9fff]/.test(document.querySelector('[role=alert]')?.textContent??''));if(document.querySelector('[aria-label="待导入的命令"]').value!=='echo retained-source')throw Error('Language switch reset the import draft');document.querySelector('[aria-label="关闭弹窗"]').click();
` : ''}
const styled = getComputedStyle(document.querySelector(${JSON.stringify(requested === 'storage-probe' ? '.panel' : appSelector)})).display === ${JSON.stringify(requested==='crypto-tools'?'grid':'flex')};
await window.devtoolspace.storage.set('browser.checks', { contextMenu: menu.defaultPrevented, isolated, interactive, styled });
`;
const view = { ...base, js: requested === 'broken' ? 'const =;' : base.js + '\n' + probe };
let readyCount = 0;
function TestApp() {
  const [result, setResult] = useState({ state: 'loading', readyCount: 0, message: '' });
  const [ticks, setTicks] = useState(0);
  useEffect(() => { const stop = suppressDefaultContextMenu(window); const timer = setInterval(() => setTicks(n => n + 1), 50); return () => { stop(); clearInterval(timer); }; }, []);
  const menu = new MouseEvent('contextmenu', { cancelable: true, bubbles: true }); window.dispatchEvent(menu);
  return <><pre id="result">{JSON.stringify({ ...result, ticks, hostContextMenu: menu.defaultPrevented, checks: testHost.service.get(pack.manifest.id)?.data['browser.checks'] })}</pre><div style={['nuitka','crypto-tools'].includes(requested)?{width:500,maxWidth:'100%'}:undefined}><PluginFrame allowCompute={requested==='crypto-tools'} view={{ ...view }} call={(method, args) => client.call(method, args)} onReady={() => { readyCount++; setResult({ state: 'ready', readyCount, message: '' }); }} onError={message => setResult({ state: 'error', readyCount, message })} /></div></>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><TestApp /></StrictMode>);
