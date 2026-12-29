import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {build} from 'vite';
import {browserPath} from './browser-path.mjs';

const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/onboarding-browser');
await mkdir(out,{recursive:true});
await build({root,logLevel:'warn',define:{'process.env.NODE_ENV':'"development"'},build:{outDir:out,emptyOutDir:false,lib:{entry:path.join(root,'tests/fixtures/onboarding-browser.tsx'),formats:['iife'],name:'OnboardingCheck',fileName:()=> 'host.js',cssFileName:'onboarding'}}});
const server=createServer(async(req,res)=>{
 const file=new URL(req.url,'http://localhost').pathname.slice(1);
 if(!file){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="onboarding.css"><div id="root"></div><script src="host.js"></script>');return;}
 if(!['host.js','onboarding.css'].includes(file)){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(path.join(out,file)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const profile=await mkdtemp(path.join(tmpdir(),'dts-onboarding-'));
const proc=spawn(browserPath(),['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--user-data-dir='+profile,'--remote-debugging-port=0',`http://127.0.0.1:${server.address().port}/`],{windowsHide:true,stdio:'ignore'});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let socket,send,sequence=0;const pending=new Map(),errors=[],checks=[];
try{
 let port;for(let i=0;i<100;i++){const value=await readFile(path.join(profile,'DevToolsActivePort'),'utf8').catch(()=> '');if(value){port=value.split('\n')[0];break;}await sleep(50);}assert.ok(port,'Browser started');
 const targets=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();socket=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 socket.onmessage=event=>{const data=JSON.parse(event.data),request=pending.get(data.id);if(data.method==='Runtime.exceptionThrown')errors.push(data.params.exceptionDetails.text);if(request){pending.delete(data.id);data.error?request.reject(Error(data.error.message)):request.resolve(data.result);}};
 await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
 send=(method,params={})=>new Promise((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>reject(Error(method+' timeout')),15000);pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject});socket.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});assert.ok(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;};
 const until=async expression=>{for(let i=0;i<240;i++){if(await evaluate(expression))return;await sleep(25);}throw Error('Timed out: '+expression);};
 const click=async expression=>{await evaluate(`(()=>{const button=${expression};button.focus();button.click();})()`);await sleep(70);};
 const button=(text,scope='document')=>`[...${scope}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
 const guide='document.querySelector(".onboarding-modal")';
 const screenshot=async name=>{const result=await send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(out,name+'.png'),Buffer.from(result.data,'base64'));};
 const pageIndex=()=>evaluate('[...document.querySelectorAll(".guide-chapters button")].findIndex(dot=>dot.classList.contains("current"))');
 const layout=async()=>{
  assert.equal(await evaluate("(()=>{const d="+guide+",r=d.getBoundingClientRect(),footer=d.querySelector('.guide-footer').getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&d.scrollWidth<=d.clientWidth+1&&footer.bottom<=r.bottom})()"),true,'Guide and footer fit the viewport');
  assert.equal(await evaluate("getComputedStyle("+guide+").width"),await evaluate("Math.min(930,innerWidth-32)+'px'"));
 };
 const next=()=>click(button('Next',guide));
 const lastPage=async()=>{while(await pageIndex()<7)await next();};
 await send('Runtime.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:920,deviceScaleFactor:1,mobile:false});
 await send('Page.reload',{ignoreCache:true});
 await until("Boolean("+guide+"?.open)");await until('Boolean(window.guideTest)');
 assert.equal(await evaluate('document.querySelectorAll(".onboarding-modal").length'),1,'StrictMode mounts one guide');
 const workspace=await evaluate('guideTest.workspace()');
 await evaluate('guideTest.language("zh-CN")');
 await until(guide+".querySelector('h2').textContent==='使用引导'");
 assert.equal(await evaluate('document.querySelectorAll(".guide-chapters button").length'),8);
 assert.equal(await evaluate('document.querySelector(".guide-counter").textContent'),'第 1 / 8 节');
 assert.equal(await evaluate('Boolean(document.querySelector(".guide-preview")&&document.querySelector(".guide-chapters"))'),true,'Chapter navigation and examples are restored');
 assert.equal(await evaluate("document.activeElement==="+guide+".querySelector('.guide-footer .primary')"),true);
 await layout();await screenshot('first-run-zh');
 await evaluate('window.originalGuidePrimary=document.querySelector(".guide-footer .primary");void 0');
 await click(button('下一步',guide));assert.equal(await pageIndex(),1);
 assert.equal(await evaluate('window.originalGuidePrimary===document.querySelector(".guide-footer .primary")'),true,'Paging retains the same primary button');
 await click(button('上一步',guide));assert.equal(await pageIndex(),0);
 assert.equal(await evaluate('document.activeElement===document.querySelector(".guide-footer .primary")'),true,'Returning to the first chapter keeps keyboard focus in the guide');
 for(let i=0;i<8;i++){assert.equal(await pageIndex(),i);await layout();if(i<7)await click(button('下一步',guide));}
 await evaluate('guideTest.language("en-US")');
 await until(guide+".querySelector('h2').textContent==='Getting started'");
 assert.equal(await pageIndex(),7);assert.equal(await evaluate('document.querySelector(".guide-counter").textContent'),'Step 8 of 8');
 assert.equal(await evaluate('Boolean('+button('Skip guide',guide)+')'),true,'Skipping remains available on the last chapter');
 await screenshot('last-page-en');
 for(let i=0;i<10;i++){
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
  assert.equal(await evaluate(guide+".contains(document.activeElement)||document.activeElement==="+guide),true,'Keyboard focus stays in the modal');
 }
 checks.push('Eight chapters with navigation and examples, bilingual content and stable keyboard focus');
 await click(button('Previous',guide));await click(button('Skip guide',guide));
 await until("!"+guide);assert.equal(await evaluate('guideTest.state().status'),'dismissed');
 assert.equal(await evaluate('guideTest.workspace()'),workspace,'Guide does not change the workspace');
 await send('Page.reload',{ignoreCache:true});await until('Boolean(document.querySelector(".nav-rail"))');await sleep(150);
 assert.equal(await evaluate("Boolean("+guide+")"),false);
 checks.push('Skipping persists across reload without changing the workspace');
 await click('document.querySelector(".nav-rail button[title=\\"Settings\\"]")');
 await until('Boolean('+button('Open getting started guide')+')');
 for(const width of [1440,1024]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:920,deviceScaleFactor:1,mobile:false});
  for(const locale of ['zh-CN','en-US']){
   await evaluate('guideTest.language('+JSON.stringify(locale)+')');await sleep(50);
   assert.equal(await evaluate('(()=>{const span=document.querySelector(".guide-setting-row > span");const range=document.createRange();range.selectNodeContents(span);return range.getClientRects().length})()'),1,'Guide settings description is one line: '+locale+' at '+width);
   assert.equal(await evaluate('(()=>{const row=document.querySelector(".guide-setting-row"),r=row.getBoundingClientRect();return row.scrollWidth<=row.clientWidth+1&&r.right<=innerWidth})()'),true,'Settings guide row fits');
  }
 }
 await screenshot('settings-single-line');
 checks.push('Settings guide description stays on one line in Chinese and English at normal and minimum desktop widths');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:920,deviceScaleFactor:1,mobile:false});
 await click(button('Open getting started guide'));
 await until("Boolean("+guide+"?.open)");assert.equal(await pageIndex(),0);
 await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await until("!"+guide);
 assert.equal(await evaluate('document.activeElement.textContent.trim()'),'Open getting started guide','Closing restores focus to the settings entry');
 await click(button('Open getting started guide'));await lastPage();await click(button('Start using DevToolSpace',guide));
 await until("!"+guide);assert.equal(await evaluate('guideTest.state().status'),'completed');
 await click(button('Open getting started guide'));await click(guide+".querySelector('.modal-header button')");
 await until("!"+guide);assert.equal(await evaluate('guideTest.state().status'),'completed');
 checks.push('Settings replay starts at chapter one, close/Escape restore context, and completion survives replay');
 await click(button('Open getting started guide'));await lastPage();await click(button('Go to project overview',guide));
 await until("!"+guide);await until('Boolean(document.querySelector(".overview-filters"))');
 assert.equal(await evaluate('guideTest.workspace()'),workspace,'Project overview entry navigates without creating or changing any project');
 await click('document.querySelector(".nav-rail button[title=\\"Settings\\"]")');await click(button('Open getting started guide'));
 for(const [width,height] of [[1024,700],[640,700],[390,640],[640,480]]){
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
  while(await pageIndex()>0)await click(button('Previous',guide));
  for(let i=0;i<8;i++){await layout();if(i<7)await next();}
  await screenshot('guide-'+width+'x'+height);
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1024,height:700,deviceScaleFactor:1,mobile:false});
 await evaluate('guideTest.dark()');await layout();await screenshot('guide-dark');
 checks.push('Project overview navigation, dark/light themes and all chapters at desktop, narrow and short viewport sizes');
 await evaluate('guideTest.failSave()');await click(guide+".querySelector('.modal-header button')");
 await until("!"+guide);await until('document.body.textContent.includes("Guide progress could not be saved")');
 checks.push('Save errors remain visible while the guide stays dismissible');
 await evaluate('guideTest.probe(false,false)');await until('Boolean(document.querySelector("#startup-probe"))');
 assert.equal(await evaluate('document.querySelector("#startup-probe").dataset.open'),'false','Wait for bootstrap before opening');
 await evaluate('startupProbe.setReady(true)');await until('document.querySelector("#startup-probe").dataset.open==="true"');
 await evaluate('startupProbe.close();startupProbe.setReady(false)');await sleep(50);
 await evaluate('startupProbe.setReady(true)');await sleep(50);
 assert.equal(await evaluate('document.querySelector("#startup-probe").dataset.open'),'false','Only one automatic opening in a launch');
 await evaluate('guideTest.probe(true,true)');await until('document.querySelector("#startup-probe").dataset.active==="true"');
 assert.equal(await evaluate('document.querySelector("#startup-probe").dataset.open'),'false','A recovered run suppresses startup onboarding');
 await evaluate('startupProbe.setActive(false)');await sleep(50);
 assert.equal(await evaluate('document.querySelector("#startup-probe").dataset.open'),'false','Finishing a recovered run does not open a late guide');
 await evaluate('startupProbe.start()');await until('document.querySelector("#startup-probe").dataset.open==="true"');
 checks.push('Startup waits for bootstrap, runs only once, skips active recovery for this launch and still allows manual replay');
 assert.deepEqual(errors,[],'No uncaught browser errors');
 const report={result:'passed',checks};await writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{
 if(send)await send('Browser.close').catch(()=>{});socket?.close();if(proc.exitCode===null)proc.kill();server.close();
 if(path.resolve(profile).startsWith(path.resolve(tmpdir())+path.sep))await rm(profile,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
}
