import test from 'node:test';
import assert from 'node:assert/strict';
import { newPyInstallerConfig } from '../plugins/pyinstaller/src/model.ts';
import { applyTemplate, captureTemplate, duplicateTemplate, emptyTemplateLibrary, importTemplates, initialTemplateConfig, mergeTemplateEdits, parseTemplateLibrary, putTemplate, removeTemplate } from '../plugins/pyinstaller/src/templates.ts';

test('templates capture only selected fields and parameters, without unrelated project paths',()=>{
 const draft=newPyInstallerConfig();draft.python='C:/Python/python.exe';draft.launcher.executable=draft.python;draft.cwd='PRIVATE_WORKDIR';draft.inputs=['PRIVATE_ENTRY.py'];draft.options={onefile:true,clean:true,name:'PRIVATE_APP'};
 const template=captureTemplate('常用参数',draft,['interpreter','platform'],['onefile','clean']);
 assert.deepEqual(Object.keys(template.values.options),['onefile','clean']);assert.equal(template.values.python,draft.python);assert.doesNotMatch(JSON.stringify(template),/PRIVATE_/);
 const library=putTemplate(emptyTemplateLibrary(),template,true),restored=parseTemplateLibrary(JSON.parse(JSON.stringify(library)));assert.deepEqual(restored,library);
 const next=initialTemplateConfig('linux',library);assert.equal(next.platform,'windows');assert.deepEqual(next.inputs,[]);assert.equal(next.options.onefile,true);
});

test('loading is an editable overlay, clears explicit defaults and resolves opposite switches',()=>{
 const source=newPyInstallerConfig();source.options={onefile:true,clean:true};
 const template=captureTemplate('覆盖选中参数',source,[],['onefile','clean','name']);
 const target=newPyInstallerConfig('linux');target.inputs=['my.py'];target.options={onedir:true,name:'old',icon:['app.ico']};const before=structuredClone(target);
 const applied=applyTemplate(target,template);assert.deepEqual(target,before);assert.equal(applied.options.onefile,true);assert.equal(applied.options.onedir,undefined);assert.equal(applied.options.name,undefined);assert.deepEqual(applied.options.icon,['app.ico']);assert.deepEqual(applied.inputs,['my.py']);assert.equal(applied.platform,'linux');
 applied.options.onefile=false;assert.equal(template.values.options.onefile,true);
});

test('saved drafts take precedence over a default template, including incomplete work',()=>{
 const source=newPyInstallerConfig();source.options.onefile=true;const template=captureTemplate('默认',source,[],['onefile']),library=putTemplate(emptyTemplateLibrary(),template,true);
 const draft=newPyInstallerConfig();draft.inputs=[''];draft.options['add-data']=['unfinished:'];assert.deepEqual(initialTemplateConfig('linux',library,draft),draft);
 assert.equal(initialTemplateConfig('linux',library,null).options.onefile,true);assert.equal(initialTemplateConfig('linux',emptyTemplateLibrary()).options.onefile,undefined);
});

test('copy, import and delete preserve identity separation and do not silently change the default',()=>{
 const template=captureTemplate('默认',newPyInstallerConfig(),['platform'],[]);const library=putTemplate(emptyTemplateLibrary(),template,true),copy=duplicateTemplate(library,template);assert.notEqual(copy.id,template.id);
 copy.values.platform='linux';assert.equal(template.values.platform,'windows');const imported=importTemplates(library,library);assert.equal(imported.templates.length,2);assert.notEqual(imported.templates[0].id,imported.templates[1].id);assert.notEqual(imported.templates[0].name,imported.templates[1].name);assert.equal(imported.defaultId,template.id);
 const removed=removeTemplate(library,template.id);assert.equal(removed.defaultId,null);assert.deepEqual(removed.templates,[]);
});

test('malformed, unsupported, oversized and contradictory template JSON is rejected',()=>{
 const template=captureTemplate('合法',newPyInstallerConfig(),['platform'],[]),library=putTemplate(emptyTemplateLibrary(),template);
 for(const change of [{format:'other'},{schemaVersion:2},{defaultId:'missing'},{templates:[template,template]},{templates:[{...template,values:{options:{unknown:true}}}]},{templates:[{...template,values:{options:{onefile:true,onedir:true}}}]},{templates:[{...template,values:{python:'C:/python.exe',options:{}}}]},{templates:[{...template,values:{options:{clean:'yes'}}}]},{templates:Array.from({length:21},(_,i)=>({...template,id:'t'+i}))},{templates:[{...template,values:{options:{paths:['x'.repeat(65000)]}}}]}])assert.throws(()=>parseTemplateLibrary({...library,...change}));
 assert.throws(()=>importTemplates(library,null));assert.deepEqual(parseTemplateLibrary(null),emptyTemplateLibrary());
});

test('edits merge unrelated changes from another window and reject stale edits',()=>{
 const first=captureTemplate('一',newPyInstallerConfig(),['platform'],[]),second=captureTemplate('二',newPyInstallerConfig(),['shell'],[]);const base=putTemplate(putTemplate(emptyTemplateLibrary(),first),second);
 const edited={...first,name:'一(修改)'},desired=putTemplate(base,edited),extra=captureTemplate('其他窗口新增',newPyInstallerConfig(),[],['clean']),fresh=putTemplate(base,extra);const merged=mergeTemplateEdits(base,desired,fresh);
 assert.deepEqual(merged.templates.map(t=>t.name),['一(修改)','二','其他窗口新增']);assert.throws(()=>mergeTemplateEdits(base,desired,putTemplate(base,{...first,name:'另一个修改'})),/其他窗口/);
});
