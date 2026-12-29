import test from 'node:test';
import assert from 'node:assert/strict';
import {createTranslator,type PluginLocaleSource} from '../src/plugin-sdk/i18n.ts';
import type {PluginLocale} from '../src/plugin-sdk/types.ts';
function source(id='zh-CN'){let locale:PluginLocale={id,name:id,nativeName:id,direction:'ltr',revision:1};const listeners=new Set<(locale:PluginLocale)=>void>();const host:PluginLocaleSource={getLocale:()=>locale,onLocaleChange:fn=>{listeners.add(fn);return()=>{listeners.delete(fn);};}};return {host,listeners,set(id:string,direction:'ltr'|'rtl'='ltr'){locale={id,name:id,nativeName:id,direction,revision:(locale.revision??0)+1};for(const fn of listeners)fn(locale);}};}
const messages={'en-US':{Save:'Save','Hello {name}':'Hello {name}','Count {0}':'Count {0}',English:'English'},'zh-CN':{Save:'保存','Hello {name}':'你好，{name}','Count {0}':'数量 {0}'},'de-DE':{Save:'Speichern'}};
test('plugin-owned dictionaries follow host language, support names/positions and fall back to English',()=>{
 const s=source(),t=createTranslator({messages},s.host);assert.equal(t.t('Save'),'保存');assert.equal(t.t('Hello {name}',{name:'Ada'}),'你好，Ada');assert.equal(t.t('Count {0}',[3]),'数量 3');assert.equal(t.t('English'),'English');assert.equal(t.t('Unknown English key'),'Unknown English key');
 s.set('de-AT');assert.equal(t.getResolvedLocale(),'de-DE');assert.equal(t.t('Save'),'Speichern');s.set('fr-FR');assert.equal(t.getResolvedLocale(),'en-US');assert.equal(t.t('Save'),'Save');assert.equal(t.t('Count {0}',[0]),'Count 0');assert.equal(t.t('Hello {name}',{name:'<img src=x>'}),'Hello <img src=x>');
});
test('dictionary instances are isolated, copied and reject non-text or over-sized packs',()=>{
 const s=source(),a=createTranslator({messages},s.host),b=createTranslator({messages:{'en-US':{Save:'Different plugin'}}},s.host);a.addMessages('zh-CN',{Save:'更新'});assert.equal(a.t('Save'),'更新');assert.equal(b.t('Save'),'Different plugin');assert.equal(messages['zh-CN'].Save,'保存');
 a.removeMessages('zh-cn');assert.equal(a.t('Save'),'Save');assert.throws(()=>a.addMessages('../bad',{}));assert.throws(()=>a.addMessages('en-US',{Save:1} as never),/dictionary|limits/);assert.throws(()=>a.addMessages('en-US',{Save:'x'.repeat(8193)}),/limits/);
 const special=createTranslator({messages:{'en-US':JSON.parse('{"__proto__":"safe","constructor":"text"}')}});assert.equal(special.t('__proto__'),'safe');assert.equal(special.t('constructor'),'text');
 const full=createTranslator({messages:{'en-US':Object.fromEntries(Array.from({length:4096},(_,i)=>['k'+i,'value']))}});assert.throws(()=>full.addMessages('en-US',{extra:'too many'}),/limits/);assert.equal(full.t('extra'),'extra');
});
test('subscriptions are lazy, removable and StrictMode-style unsubscribe/resubscribe still receives updates',()=>{
 const s=source(),t=createTranslator({messages},s.host);assert.equal(s.listeners.size,0);let calls=0;const listener=()=>calls++;const first=t.subscribe(listener);assert.equal(s.listeners.size,1);const before=t.getSnapshot();first();assert.equal(s.listeners.size,0);const second=t.subscribe(listener);s.set('en-US');assert.notEqual(t.getSnapshot(),before);assert.equal(calls,1);t.addMessages('en-US',{Save:'New'});assert.equal(calls,2);second();assert.equal(s.listeners.size,0);s.set('zh-CN');assert.equal(calls,2);assert.equal(t.t('Save'),'保存');t.dispose();
});
test('script-sensitive matching avoids replacing Traditional Chinese with Simplified Chinese and handles RTL fallback',()=>{
 const s=source('zh-Hant-HK'),t=createTranslator({messages},s.host);assert.equal(t.getResolvedLocale(),'en-US');t.addMessages('zh-Hant',{Save:'儲存'});assert.equal(t.t('Save'),'儲存');assert.equal(t.getDirection(),'ltr');s.set('ar-SA','rtl');assert.equal(t.getResolvedLocale(),'en-US');assert.equal(t.getDirection(),'ltr');t.addMessages('ar',{Save:'حفظ'});assert.equal(t.getResolvedLocale(),'ar');assert.equal(t.getDirection(),'rtl');
});
