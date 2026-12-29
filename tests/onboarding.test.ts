import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {guideState,rememberGuide,ONBOARDING_KEY} from '../src/features/onboarding/state.ts';
import {configureCachePersistence,writeCacheLocal} from '../src/utils/cache.ts';

test('missing, corrupt and unknown guide records require onboarding',()=>{
  for(const record of ['null','{','{}','{"version":2,"status":"completed"}','{"version":1,"status":"unknown"}']){
    writeCacheLocal(ONBOARDING_KEY,record);assert.equal(guideState(),null);
  }
});

test('skip and completion are durably persisted; replay cannot downgrade completion',async()=>{
  const writes:{key:string;value:string}[]=[];
  configureCachePersistence(async(key,value)=>{writes.push({key,value});});
  writeCacheLocal(ONBOARDING_KEY,'null');
  await rememberGuide('dismissed');assert.deepEqual(guideState(),{version:1,status:'dismissed'});
  await rememberGuide('completed');assert.deepEqual(guideState(),{version:1,status:'completed'});
  await rememberGuide('dismissed');assert.deepEqual(guideState(),{version:1,status:'completed'});
  assert.equal(writes.length,3);assert.ok(writes.every(entry=>entry.key===ONBOARDING_KEY));
  assert.equal(JSON.parse(writes.at(-1)!.value).status,'completed');
});

test('a failed native save does not falsely mark the first-run guide as seen',async()=>{
  writeCacheLocal(ONBOARDING_KEY,'null');
  configureCachePersistence(async()=>{throw Error('Storage unavailable');});
  await assert.rejects(rememberGuide('dismissed'),/Storage unavailable/);
  assert.equal(guideState(),null);
  configureCachePersistence(async()=>undefined);
});

test('guide strings have Chinese and English translations, including chapter content',()=>{
  const source=readFileSync(new URL('../src/features/onboarding/GettingStarted.tsx',import.meta.url),'utf8');
  const keys=[...source.matchAll(/(?:title:|heading:|summary:|\bt\()\s*'([^']+)'/g)].map(match=>match[1]);
  assert.ok(keys.length>=35,'Chapter titles, summaries and controls are included');
  for(const locale of ['zh-CN','en-US']){
    const pack=JSON.parse(readFileSync(new URL(`../src/i18n/${locale}.json`,import.meta.url),'utf8'));
    for(const key of keys)assert.equal(typeof pack.messages[key],'string',locale+': '+key);
  }
});
