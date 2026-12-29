import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {OPTIONS as pyOptions} from '../plugins/pyinstaller/src/options.ts';
import {OPTIONS as nuitkaOptions} from '../plugins/nuitka/src/options.ts';
import {createTranslator} from '../src/plugin-sdk/i18n.ts';
for(const [name,options] of [['pyinstaller',pyOptions],['nuitka',nuitkaOptions]] as const){
 test(`${name} owns complete English and Chinese option labels and help`,async()=>{
  const load=(id:string)=>readFile(new URL(`../plugins/${name}/src/locales/${id}.json`,import.meta.url),'utf8').then(JSON.parse);
  const en=await load('en-US') as Record<string,string>,zh=await load('zh-CN') as Record<string,string>;
  assert.deepEqual(Object.keys(en).sort(),Object.keys(zh).sort());
  for(const [key,value] of Object.entries(en)){assert.ok(!/[\u3400-\u9fff]/.test(key),key);assert.ok(!/[\u3400-\u9fff]/.test(value),key);assert.equal(typeof zh[key],'string');assert.deepEqual([...value.matchAll(/\{(\d+)\}/g)].map(m=>m[1]).sort(),[...zh[key].matchAll(/\{(\d+)\}/g)].map(m=>m[1]).sort(),key);}
  for(const option of options){for(const suffix of ['label','hint']){const key=`option.${option.key}.${suffix}`;assert.ok(en[key]?.trim(),key);assert.ok(zh[key]?.trim(),key);}assert.match(zh[`option.${option.key}.hint`],/[\u3400-\u9fff]/);}
  const t=createTranslator({messages:{'en-US':en,'zh-CN':zh}},{getLocale:()=>({id:'de-DE',name:'German',nativeName:'Deutsch',direction:'ltr'}),onLocaleChange:()=>()=>{}});assert.equal(t.t('Quick configuration'),'Quick configuration');
 });
}
test('crypto plugin keeps its own matching English-key dictionaries',async()=>{
 const en=JSON.parse(await readFile(new URL('../plugins/crypto-tools/src/locales/en-US.json',import.meta.url),'utf8')),zh=JSON.parse(await readFile(new URL('../plugins/crypto-tools/src/locales/zh-CN.json',import.meta.url),'utf8'));
 assert.deepEqual(Object.keys(en).sort(),Object.keys(zh).sort());for(const key of Object.keys(en)){assert.ok(!/[\u3400-\u9fff]/.test(key));assert.equal(typeof en[key],'string');assert.equal(typeof zh[key],'string');}
});

test('builder template copies localize only their generated suffix, retaining user names and parameter values',async()=>{
 const py=await import('../plugins/pyinstaller/src/templates.ts'),pm=await import('../plugins/pyinstaller/src/model.ts');
 const nuitka=await import('../plugins/nuitka/src/templates.ts'),nm=await import('../plugins/nuitka/src/model.ts');
 for(const [templates,draft] of [[py,pm.newPyInstallerConfig()],[nuitka,nm.newNuitkaConfig()]] as const){
  draft.python='C:/中文路径/python.exe';
  const source=templates.captureTemplate('我的 Build',draft,['interpreter'],[]),library=templates.putTemplate(templates.emptyTemplateLibrary(),source,false);
  const copy=templates.duplicateTemplate(library,source,'copy');assert.equal(copy.name,'我的 Build copy');assert.deepEqual(copy.values,source.values);assert.equal(source.name,'我的 Build');
  const imported=templates.importTemplates(library,library,'copy');assert.equal(imported.templates[1].name,'我的 Build copy');assert.deepEqual(imported.templates[1].values,source.values);
 }
});
