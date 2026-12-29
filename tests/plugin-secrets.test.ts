import test from 'node:test';
import assert from 'node:assert/strict';
import {PluginService,type PluginHostDependencies} from '../src/plugins/service.ts';
import {pluginRecord} from '../src/plugins/catalog.ts';
import {parsePluginPackage} from '../src/plugin-sdk/package.ts';
import {CORE_PERMISSIONS} from '../src/plugin-sdk/permissions.ts';
import {createFrameDocument} from '../src/plugins/frame-document.ts';
const pack=parsePluginPackage({schemaVersion:1,manifest:{id:'example.secrets',name:'Secrets',version:'1.0.0',apiVersion:1,author:'Test',description:'Test',permissions:[{name:'storage.secrets',reason:'Keys'},{name:'storage',reason:'Settings'},{name:'compute.local',reason:'Compute'}],contributes:{navigation:[],project:[],toolbar:[],step:[]}},views:[{id:'main',title:'Secrets',html:'<div></div>',css:'',js:'// test'}]},Object.keys(CORE_PERMISSIONS));
function fixture(allowed=true){const received:string[]=[],values=new Map<string,string>();const deps:PluginHostDependencies={projects:()=>[],selection:()=>({projectId:null,flowId:null}),theme:()=>({}),notify(){},persist(){},appendCommand:()=>({stepId:'x'}),openPanel(){},openWindow:async()=>{},secrets:{get:async(id,key)=>{received.push(id);return values.get(id+'/'+key)??null;},set:async(id,key,value)=>{received.push(id);values.set(id+'/'+key,value);},remove:async(id,key)=>{received.push(id);values.delete(id+'/'+key);}}};const service=new PluginService([pluginRecord(pack,{permissions:allowed?['storage.secrets','storage','compute.local']:[],projects:[],readPaths:[]})],deps);return {service,deps,received,values};}
test('secret RPC requires permission and never accepts a caller-selected namespace',async()=>{
 const denied=fixture(false);await assert.rejects(denied.service.invoke(pack.manifest.id,'secrets.set',{key:'key',value:'secret'}),/权限/);assert.equal(denied.received.length,0);
 const {service,received}=fixture();const secret='PRIVATE_KEY_NOT_IN_LOGS';await service.invoke(pack.manifest.id,'secrets.set',{key:'key',value:secret,pluginId:'another.plugin'});assert.equal(await service.invoke(pack.manifest.id,'secrets.get',{key:'key'}),secret);assert.deepEqual(received,['example.secrets','example.secrets']);assert.equal(JSON.stringify(service.getSnapshot()).includes(secret),false);await service.invoke(pack.manifest.id,'secrets.remove',{key:'key'});assert.equal(await service.invoke(pack.manifest.id,'secrets.get',{key:'key'}),null);
 await assert.rejects(service.invoke(pack.manifest.id,'secrets.set',{key:'key',value:'a'.repeat(16385)}),/16 KiB/);await assert.rejects(service.invoke(pack.manifest.id,'secrets.get',{key:'../other'}),/存储键/);
});
test('revoking permission during a secret read prevents the value reaching the plugin',async()=>{
 const {service,deps}=fixture();let complete!:(s:string)=>void;deps.secrets!.get=()=>new Promise(resolve=>{complete=resolve;});const read=service.invoke(pack.manifest.id,'secrets.get',{key:'key'});service.updateGrants(pack.manifest.id,{permissions:[],projects:[],readPaths:[]});complete('secret-value');await assert.rejects(read);assert.ok(!JSON.stringify(service.getSnapshot()).includes('secret-value'));
});
test('unsupported hosts fail without storing secrets in ordinary plugin data',async()=>{
 const {service,deps}=fixture();delete deps.secrets;assert.equal(service.context(pack.manifest.id).capabilities?.secureStorage,false);await assert.rejects(service.invoke(pack.manifest.id,'secrets.set',{key:'key',value:'secret'}),/不提供/);assert.deepEqual(service.get(pack.manifest.id)?.data,{});
});
test('worker and WASM permissions are off by default and do not enable networking or eval',()=>{
 const blocked=createFrameDocument(pack.views[0],'frame').document;assert.match(blocked,/worker-src 'none'/);assert.ok(!blocked.includes('wasm-unsafe-eval'));
 const allowed=createFrameDocument(pack.views[0],'frame',undefined,true).document;assert.match(allowed,/worker-src blob:/);assert.match(allowed,/'wasm-unsafe-eval'/);assert.ok(!allowed.includes("'unsafe-eval'"));assert.match(allowed,/connect-src 'none'/);
});
