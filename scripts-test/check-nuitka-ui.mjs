import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {JSDOM} from 'jsdom';
const root=path.resolve(import.meta.dirname,'..'),out=path.join(root,'artifacts/nuitka');await mkdir(out,{recursive:true});
const pack=JSON.parse(await readFile(path.join(root,'plugins/nuitka/plugin.generated.json'),'utf8'));
const catalogue=JSON.parse(await readFile(path.join(root,'plugins/nuitka/src/options.generated.json'),'utf8'));
assert.equal(pack.manifest.id,'devtoolspace.nuitka');assert.ok(pack.manifest.permissions.every(p=>!p.name.startsWith('backend.')));assert.ok(pack.manifest.icon.startsWith('<svg')||pack.manifest.icon.includes('<svg'));
const storage=new Map(),copied=[],saved=[],appended=[],picked=[];let fileText='',pickResult=null,granted=pack.manifest.permissions.map(p=>p.name);
const sdk={context:{get:async()=>({apiVersion:1,plugin:{id:pack.manifest.id,name:'Nuitka',version:'1.0.0'},permissions:granted,currentProjectId:'p1',currentFlowId:'f1',theme:{}})},storage:{get:async key=>structuredClone(storage.get(key)),set:async(key,value)=>storage.set(key,structuredClone(value))},workspace:{listProjects:async()=>[{id:'p1',name:'Project',flows:[{id:'f1',name:'Flow'}]}],variables:async()=>({project:{ENTRY:'app.py'},environment:{},builtins:{}}),appendCommand:async args=>{appended.push(args);return {stepId:'added'};}},ui:{readText:async()=>({path:'input.cmd',contents:fileText}),saveText:async(text,filename)=>{saved.push({text,filename});return filename;},copyText:async text=>{copied.push(text);},pickPath:async(kind,current)=>{picked.push({kind,current});return pickResult;},openSettings:async()=>{}}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let dom,doc;
async function until(check){for(let i=0;i<200;i++){if(check())return;await sleep(20);}throw Error('Timeout: '+check+'\n'+doc.body.textContent.slice(-2000));}
const label=(name,scope=doc)=>{const el=[...scope.querySelectorAll('[aria-label]')].find(e=>e.getAttribute('aria-label')===name);assert.ok(el,'Missing '+name);return el;};
const button=(name,scope=doc)=>{const el=[...scope.querySelectorAll('button')].find(e=>e.textContent.trim()===name);assert.ok(el,'Missing button '+name);return el;};
const dialog=name=>doc.querySelector(`[role=dialog][aria-label="${name}"]`);
async function click(el){assert.equal(el.disabled,false,el.outerHTML);el.click();await sleep(15);}
async function set(el,value){const proto=el.tagName==='SELECT'?dom.window.HTMLSelectElement.prototype:el.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:dom.window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new dom.window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));await sleep(15);}
async function mount(){dom=new JSDOM(pack.views[0].html,{runScripts:'outside-only',pretendToBeVisual:true});doc=dom.window.document;Object.assign(dom.window,{structuredClone,TextEncoder,TextDecoder});dom.window.devtoolspace=sdk;dom.window.eval(pack.views[0].js);await until(()=>doc.querySelector('.nuitka-app')&&!button('↓ 导入命令').disabled);}
const checks=[];
try{
 await mount();await set(label('Python 可执行文件'),'C:/Python/python.exe');await set(label('入口文件'),'C:/project/app.py');await set(label('工作目录'),'C:/project');await set(label('编译模式'),'onefile');await set(label('Windows 控制台'),'disable');
 await click(button('复制命令'));assert.match(copied.at(-1),/nuitka/);assert.match(copied.at(-1),/--mode=onefile/);assert.match(copied.at(-1),/--windows-console-mode=disable/);
 await click(button('↑ 导出脚本'));assert.match(saved.at(-1).text,/Set-Location/);assert.match(saved.at(-1).filename,/\.ps1$/);
 await click(label('选择工作目录'));assert.equal(label('工作目录').value,'C:/project');assert.deepEqual(picked.at(-1),{kind:'directory',current:'C:/project'});
 checks.push('Quick mode generates Nuitka commands, exports working-directory scripts and uses current paths in native pickers');
 await click(button('包含文件映射 [0]'));let modal=dialog('编辑包含文件映射');await click(button('＋ 添加映射',modal));await set(label('包含文件映射源 1',modal),'C:/data/*.txt');await set(label('包含文件映射目标 1',modal),'../escape');await click(button('应用',modal));assert.ok(modal.querySelector('[role=alert]'));await set(label('包含文件映射目标 1',modal),'data/');await set(label('递归匹配模式 1',modal),'**/*.txt');await set(label('递归匹配模式 1',modal),'');await click(button('应用',modal));assert.equal(dialog('编辑包含文件映射'),null);
 await click(button('精细配置'));const seen=new Set();
 const titles=['输入与输出','依赖模块','资源与元数据','单文件','编译器与优化','运行与环境','Windows','macOS','Linux','版本信息','安装包','Nuitka 插件','报告与日志','容器','开发与调试'];
 for(const title of titles){await click(button(title,doc.querySelector('.pi-option-tabs')));for(const row of doc.querySelectorAll('[data-option]'))seen.add(row.dataset.option);}
 assert.deepEqual([...seen].sort(),catalogue.options.map(d=>d.key).sort());
 // Exercise every control and reset, including every list editor's cancel path.
 for(const def of catalogue.options){await set(label('搜索 Nuitka 参数'),def.key);const row=[...doc.querySelectorAll('[data-option]')].find(r=>r.dataset.option===def.key);assert.ok(row,def.key);
  if(def.kind==='list'){await click(label('编辑'+def.label,row));assert.ok(dialog('编辑'+def.label));await click(button('取消',dialog('编辑'+def.label)));}
  else{const el=label(def.label,row);if(def.kind==='flag')await click(el);else await set(el,def.choices?.[0]??'Temporary value');assert.ok(label('重置 --'+def.key,row));await click(label('重置 --'+def.key,row));assert.equal(row.querySelector('[aria-label="重置 --'+def.key+'"]'),null);}
 }
 await set(label('搜索 Nuitka 参数'),'');await click(button('快速配置'));await set(label('编译模式'),'onefile');
 checks.push('All 201 help options render in categorized fine mode with working scalar controls, list dialogs, search and conditional reset actions');
 await click(button('参数模板'));modal=dialog('参数模板');await click(button('当前参数另存为模板',modal));modal=dialog('保存为参数模板');await set(label('模板名称',modal),'常用 Nuitka 单文件');await click([...modal.querySelectorAll('label')].find(e=>e.textContent.trim()==='设为默认模板').querySelector('input'));assert.equal(label('保存入口脚本 / 包目录',modal).checked,false);await click(button('保存模板',modal));await until(()=>storage.get('nuitka.templates.v1')?.templates.length===1);assert.equal(storage.has('pyinstaller.templates.v1'),false);assert.doesNotMatch(JSON.stringify(storage.get('nuitka.templates.v1')),/C:\/project/);
 await click(button('导出模板',dialog('参数模板')));assert.equal(saved.at(-1).filename,'nuitka-templates.json');await click(button('关闭',dialog('参数模板')));await click(label('新建构建配置'));modal=dialog('新建构建配置');assert.ok(label('新建配置使用模板',modal).value);await click(button('新建',modal));assert.equal(label('编译模式').value,'onefile');assert.equal(label('入口文件').value,'');
 checks.push('Selective parameter templates, defaults, exports and draft storage are private to Nuitka and do not capture unselected project paths');
 await click(button('↓ 导入命令'));modal=dialog('导入 Nuitka 命令');await set(label('待导入的命令',modal),'python -m nuitka --unknown app.py');await click(button('解析命令',modal));assert.ok(modal.querySelector('[role=alert]'));assert.ok(button('导入配置',modal).disabled);
 await set(label('待导入的命令',modal),'cd /d C:\\project\nset ENTRY=app.py\npython -m nuitka --mode=onefile %ENTRY%\npython -m nuitka --mode=standalone second.py');await set(label('导入命令格式',modal),'cmd');await click(button('解析命令',modal));assert.equal(label('选择导入的 Nuitka 命令',modal).options.length,2);await click(button('确认问题并导入',modal));assert.equal(label('入口文件').value,'app.py');
 await click(button('命令'));await set(label('导出命令格式'),'cmd');await click(button('添加为流程步骤'));assert.equal(appended.length,1);assert.equal(appended[0].kind,'Cmd');assert.match(appended[0].command,/nuitka/);assert.equal(appended[0].cwd,'C:/project');await click(button('引用路径'));assert.match(dialog('引用路径').textContent,/未检查/);await click(button('关闭',dialog('引用路径')));
 await sleep(550);assert.equal(storage.get('nuitka.config').inputs[0],'app.py');dom.window.close();await mount();assert.equal(label('入口文件').value,'app.py');
 checks.push('Malformed commands cannot import; CMD prefixes and multiple invocations can be reviewed, appended as a step and restored after reload');
 dom.window.close();granted=[];await mount();assert.ok(button('参数模板').disabled);assert.ok(button('↑ 导出脚本').disabled);assert.ok(button('复制命令').disabled);assert.match(button('参数模板').title,/授权/);
 checks.push('Denied permissions disable storage, file exports and clipboard with hover reasons; plugin has no backend execution capability');
 const report={result:'passed',environment:'Compiled React plugin in jsdom; SDK storage/dialog/clipboard/workspace mocked; no Python or compiler execution',options:seen.size,packageBytes:Buffer.byteLength(JSON.stringify(pack)),checks};await writeFile(path.join(out,'ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{dom?.window.close();}
