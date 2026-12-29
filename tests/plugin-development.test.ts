import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginDevelopment, type DeveloperDirectory } from '../src/plugins/development.ts';
import { developmentScripts } from '../src/plugins/development-maps.ts';
import { PluginService } from '../src/plugins/service.ts';
import { pluginRecord } from '../src/plugins/catalog.ts';
import { parsePluginFolder } from '../src/plugin-sdk/folder.ts';
import { CORE_PERMISSIONS } from '../src/plugin-sdk/permissions.ts';
function directory(code='// old',permissions=['ui.navigation']):DeveloperDirectory{return{token:'selected-token',path:'selected-folder',revision:code+permissions.join(),maps:{},files:{'manifest.json':JSON.stringify({id:'example.dev',name:'Development',version:'1.0.0',apiVersion:1,contributes:{navigation:[{id:'dev',title:'Dev',view:'main'}]},views:[{id:'main',title:'Dev',js:['first.js','main.js']}]}),'permissions.json':JSON.stringify(permissions.map(name=>({name,reason:'Development'}))),'first.js':'// helper\nwindow.helper=1;','main.js':code}};}
function fixture(){const first=directory(),pack=parsePluginFolder(first.files,Object.keys(CORE_PERMISSIONS));const service=new PluginService([pluginRecord(pack,{permissions:['ui.navigation'],projects:[],readPaths:[]})],{projects:()=>[],selection:()=>({}),theme:()=>({}),persist:()=>{},notify:()=>{},appendCommand:()=>({stepId:'draft'}),openPanel:()=>{},openWindow:async()=>{}});let next:DeveloperDirectory|null=null,error:Error|null=null;const forgotten:string[]=[];const controller=new PluginDevelopment(service,{refresh:async()=>{if(error)throw error;return next;},forget:async token=>{forgotten.push(token);}});controller.setEnabled(true);controller.attach(pack.manifest.id,first);return{controller,service,forgotten,setNext:(value:DeveloperDirectory|null)=>{next=value;},setError:(value:Error|null)=>{error=value;}};}
test('development updates preserve grants and private data; failed reads retain installed code',async()=>{
 const f=fixture();f.service.get('example.dev')!.data.note='keep';f.setNext(directory('// new'));await f.controller.refresh('example.dev');assert.match(f.service.get('example.dev')!.pack.views[0].js,/new/);assert.equal(f.service.get('example.dev')!.data.note,'keep');assert.deepEqual(f.service.get('example.dev')!.grants.permissions,['ui.navigation']);
 f.setError(new Error('half-written manifest'));await f.controller.refresh('example.dev');assert.match(f.service.get('example.dev')!.pack.views[0].js,/new/);assert.equal(f.controller.getSnapshot().sources['example.dev'].error,'half-written manifest');
 f.setError(null);f.setNext(directory('// repaired'));await f.controller.refresh('example.dev',true);assert.equal(f.controller.getSnapshot().sources['example.dev'].error,'');
});
test('changed permission declarations require explicit approval and never silently grant new capabilities',async()=>{
 const f=fixture();f.setNext(directory('// new permissions',['ui.navigation','ui.clipboard']));await f.controller.refresh('example.dev');const pending=f.controller.getSnapshot().sources['example.dev'].pending!;assert.ok(pending);assert.match(f.service.get('example.dev')!.pack.views[0].js,/old/);assert.deepEqual(f.service.get('example.dev')!.grants.permissions,['ui.navigation']);
 f.setNext(directory('// changed while reviewing',['ui.navigation','ui.clipboard']));await f.controller.refresh('example.dev');assert.throws(()=>f.controller.approve('example.dev',pending.pack,{permissions:['ui.navigation'],projects:[],readPaths:[]}),/changed during review/);
 const latest=f.controller.getSnapshot().sources['example.dev'].pending!;f.controller.approve('example.dev',latest.pack,{permissions:['ui.navigation'],projects:[],readPaths:[]});assert.match(f.service.get('example.dev')!.pack.views[0].js,/changed while reviewing/);assert.deepEqual(f.service.get('example.dev')!.grants.permissions,['ui.navigation']);assert.equal(f.controller.getSnapshot().sources['example.dev'].pending,undefined);
});
test('disabled developer mode skips reads and detaching releases only the selected directory token',async()=>{
 const f=fixture();f.controller.setEnabled(false);f.setNext(directory('// ignored'));await f.controller.refresh('example.dev');assert.match(f.service.get('example.dev')!.pack.views[0].js,/old/);f.controller.detach('example.dev');assert.deepEqual(f.forgotten,['selected-token']);assert.ok(f.service.get('example.dev'));
});
test('a late directory reply cannot reinstall a detached plugin source',async()=>{
 const f=fixture();let resolve!:(value:DeveloperDirectory)=>void;
 const controller=new PluginDevelopment(f.service,{refresh:()=>new Promise(r=>{resolve=r;}),forget:async()=>{}});
 controller.setEnabled(true);controller.attach('example.dev',directory());const pending=controller.refresh('example.dev');controller.detach('example.dev');resolve(directory('// too late'));await pending;
 assert.match(f.service.get('example.dev')!.pack.views[0].js,/old/);assert.equal(controller.getSnapshot().sources['example.dev'],undefined);
});
test('Source Maps preserve separate JavaScript files and localize authored TSX sources without external fetching',()=>{
 const d=directory('// second');const maps=developmentScripts(d,'example.dev');const plain=JSON.parse(maps.main.sourceMap);assert.equal(plain.sections.length,2);assert.equal(plain.sections[1].offset.line,3);assert.equal(plain.sections[0].map.sourcesContent[0],d.files['first.js']);
 d.maps['main.js.map']=JSON.stringify({version:3,sources:['../../src/Panel.tsx'],sourcesContent:['export function Panel(){}'],mappings:'AAAA',names:[]});const react=JSON.parse(developmentScripts(d,'example.dev').main.sourceMap);assert.equal(react.sections[1].map.sources[0],'devtoolspace-plugin://example.dev/src/Panel.tsx');assert.equal(react.sections[1].map.sourcesContent[0],'export function Panel(){}');
});
