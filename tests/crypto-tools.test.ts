import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,createCipheriv,pbkdf2Sync,randomBytes as nodeRandom} from 'node:crypto';
import {hash,hmac,argon,verifyArgon,aesEncrypt,aesDecrypt,hashFiles,folderManifest,validateArgon,type AesOptions} from '../plugins/crypto-tools/src/engine.ts';
import {decode,encode,uuid,ulid,randomBytes,randomInteger,utf8} from '../plugins/crypto-tools/src/encoding.ts';
import {algorithms,algorithmName,hmacSupported} from '../plugins/crypto-tools/src/catalog.ts';
import {KeyTemplates} from '../plugins/crypto-tools/src/templates.ts';
import type {DevToolSpacePluginSDK} from '../src/plugin-sdk/index.ts';

test('standard digest and HMAC vectors match Node, including empty and Unicode data',async()=>{
 for(const a of algorithms.filter(a=>['SHA','MD5','RIPEMD'].some(prefix=>a.startsWith(prefix)))){
  const nodeName=a.toLowerCase().replace(/^ripemd-/,'ripemd').replace(/^sha-(\d)/,'sha$1');
  for(const text of ['','123','中文\n retained whitespace ']){
   assert.equal(await hash(a,utf8(text)),createHash(nodeName).update(text).digest('hex'),a);
   assert.equal(await hmac(a,utf8('independent-key'),utf8(text)),createHmac(nodeName,'independent-key').update(text).digest('hex'),a);
  }
 }
 assert.equal(await hash('xxHash64',utf8('')),'ef46db3751d8e999');
 assert.equal(await hash('CRC32',utf8('123456789')),'cbf43926');
 assert.equal(algorithmName('sha_256'),'SHA-256');assert.throws(()=>algorithmName('sha-64'),/不支持/);assert.equal(hmacSupported('xxHash64'),false);
 await assert.rejects(hmac('xxHash64',utf8('key'),utf8('data')),/不提供/);
 assert.equal(await hash('SHA-256',utf8('abc'),'base64'),createHash('sha256').update('abc').digest('base64'));
});
test('encoding keeps exact bytes and distinguishes text numbers from binary numeric formats',()=>{
 assert.deepEqual(decode('0x00 ff','hex'),Uint8Array.of(0,255));assert.equal(encode(decode('AP8=','base64')),'00ff');assert.throws(()=>decode('a','hex'));assert.throws(()=>decode('invalid','base64'));
 assert.equal(encode(decode('123','utf8')),'313233');assert.equal(encode(decode('123','int32-le')),'7b000000');assert.equal(encode(decode('-1','int64-be')),'ffffffffffffffff');assert.equal(encode(decode('1','float64-be')),'3ff0000000000000');assert.throws(()=>decode('2147483648','int32-le'),/范围/);assert.throws(()=>decode('9007199254740993.5','int64-be'));
});
test('Argon2 PHC verifies correct data and rejects wrong data or excessive resource parameters',async()=>{
 const encoded=await argon('123',{variant:'argon2id',memory:1024,iterations:2,parallelism:1,length:32,salt:'000102030405060708090a0b0c0d0e0f'});
 assert.match(encoded,/^\$argon2id\$v=19\$m=1024,t=2,p=1\$/);assert.equal(await verifyArgon('123',encoded),true);assert.equal(await verifyArgon('other',encoded),false);
 await assert.rejects(verifyArgon('x',encoded.replace('m=1024','m=999999999')),/范围/);assert.throws(()=>validateArgon({memory:8,parallelism:4,iterations:3,length:32}),/范围/);
 await assert.rejects(verifyArgon('x','$argon2id$v=16$m=1024,t=2,p=1$a$b'),/PHC/);
});
test('old Python AES GCM and CBC wire formats decrypt and encrypt interoperably',async()=>{
 const pass='key with 中文',text='123\n中文',iv=nodeRandom(12),key=createHash('sha256').update(pass).digest(),c=createCipheriv('aes-256-gcm',key,iv);const old=Buffer.concat([iv,c.update(text),c.final(),c.getAuthTag()]).toString('hex');
 const opts:AesOptions={mode:'legacy-gcm',key:pass,keyEncoding:'hex',aad:''};assert.equal(await aesDecrypt('0x'+old,opts),text);
 const generated=await aesEncrypt(text,opts);assert.equal(await aesDecrypt(generated,opts),text);assert.notEqual(generated,await aesEncrypt(text,opts));
 const keyCBC=createHmac('sha256',pass).update('FixedSaltForDerivation_v1').digest(),ivCBC=nodeRandom(16),cipherCBC=createCipheriv('aes-256-cbc',keyCBC,ivCBC);const legacyCBC=Buffer.concat([ivCBC,cipherCBC.update(text),cipherCBC.final()]).toString('base64');
 assert.equal(await aesDecrypt(legacyCBC,{...opts,mode:'legacy-cbc'}),text);assert.equal(await aesDecrypt(await aesEncrypt(text,{...opts,mode:'legacy-cbc'}),{...opts,mode:'legacy-cbc'}),text);
 await assert.rejects(aesDecrypt(old,{...opts,key:'wrong'}));await assert.rejects(aesDecrypt(old.slice(0,-2)+'ff',opts));
});
test('versioned AES authenticates metadata and payload and uses a random salt and nonce',async()=>{
 const opts:AesOptions={mode:'secure-gcm',key:'a reusable passphrase',keyEncoding:'hex',aad:'public metadata'},text='message';
 const value=await aesEncrypt(text,opts);assert.equal(await aesDecrypt(value,opts),text);assert.notEqual(value,await aesEncrypt(text,opts));
 const data=JSON.parse(new TextDecoder().decode(decode(value.slice(5),'base64')));assert.equal(data.iterations,600000);assert.equal(decode(data.salt,'base64').length,16);
 const derived=pbkdf2Sync(opts.key,decode(data.salt,'base64'),600000,32,'sha256');assert.equal(derived.length,32);
 data.aad='tampered';await assert.rejects(aesDecrypt('DTS1.'+encode(utf8(JSON.stringify(data)),'base64'),opts));data.iterations=999999999;await assert.rejects(aesDecrypt('DTS1.'+encode(utf8(JSON.stringify(data)),'base64'),opts),/参数/);
 const raw={...opts,mode:'raw-gcm' as const,key:encode(randomBytes(32))};assert.equal(await aesDecrypt(await aesEncrypt('',raw),raw),'');await assert.rejects(aesEncrypt('x',{...raw,key:'00'}),/16、24/);
});
test('files hash in chunks, and folder manifest depends only on sorted path, size and digest',async()=>{
 const files=[{name:'子目录/b.txt',blob:new Blob(['中文'])},{name:'a.txt',blob:new Blob(['hello'])},{name:'empty',blob:new Blob([])}];let progress=0;
 const first=await hashFiles('SHA-256',files,true,(done)=>{progress=done;});const reversed=await hashFiles('SHA-256',[...files].reverse(),true);assert.equal(first.overall,reversed.overall);assert.equal(progress,11);assert.equal(first.files[1].digest,createHash('sha256').update('hello').digest('hex'));assert.equal(first.files[2].digest,createHash('sha256').update('').digest('hex'));
 assert.equal(first.overall,createHash('sha256').update(first.manifest!).digest('hex'));assert.notEqual(first.overall,(await hashFiles('SHA-256',files.map((f,i)=>i===1?{...f,name:'renamed'}:f),true)).overall);
 const base64=await hashFiles('SHA-256',files,true,undefined,'base64');assert.equal(base64.manifest,first.manifest);assert.equal(base64.overall,createHash('sha256').update(first.manifest!).digest('base64'));assert.equal(base64.files[0].digest,createHash('sha256').update('中文').digest('base64'));
 const large=new Uint8Array(2*1024*1024+13).fill(127);assert.equal((await hashFiles('SHA-256',[{name:'big',blob:new Blob([large])}],false)).files[0].digest,createHash('sha256').update(large).digest('hex'));
 assert.throws(()=>folderManifest('SHA-256',[{path:'../escape',size:1,digest:'x'}]),/路径/);assert.throws(()=>folderManifest('SHA-256',[first.files[0],first.files[0]]),/重复/);
});
test('secure random output has expected UUID / ULID formats, lengths and inclusive bounds',()=>{
 const ids=new Set<string>();for(let i=0;i<100;i++){const id=uuid();assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);ids.add(id);const integer=BigInt(randomInteger('-10','10'));assert.ok(integer>=-10n&&integer<=10n);}
 assert.equal(ids.size,100);assert.match(uuid(false),/^[a-f0-9]{32}$/);assert.match(ulid(),/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);assert.equal(randomInteger('7','7'),'7');assert.equal(randomBytes(32).length,32);assert.throws(()=>randomBytes(65537));assert.throws(()=>randomInteger('2','1'));
});
test('key templates store only metadata in ordinary settings and use a separate secure store',async()=>{
 const settings=new Map<string,unknown>(),secrets=new Map<string,string>();let available=true;const sdk={storage:{get:async(k:string)=>structuredClone(settings.get(k)??null),set:async(k:string,v:unknown)=>{settings.set(k,structuredClone(v));},remove:async()=>{}},secrets:{get:async(k:string)=>{if(!available)throw new Error('locked');return secrets.get(k)??null;},set:async(k:string,v:string)=>{secrets.set(k,v);},remove:async(k:string)=>{secrets.delete(k);}}} as unknown as DevToolSpacePluginSDK;
 const vault=new KeyTemplates(sdk),record=await vault.save({name:'Shared key',kind:'hmac',algorithm:'SHA-256',encoding:'utf8'},'DO_NOT_PERSIST_PLAINTEXT');assert.ok(!JSON.stringify([...settings]).includes('DO_NOT_PERSIST_PLAINTEXT'));
 assert.equal((await new KeyTemplates(sdk).restore(record.id)).secret,'DO_NOT_PERSIST_PLAINTEXT');await vault.rename(record.id,'new name');assert.equal((await vault.list()).items[0].name,'new name');available=false;await assert.rejects(vault.restore(record.id),/locked/);available=true;await vault.remove(record.id);assert.equal(secrets.size,0);assert.deepEqual((await vault.list()).items,[]);assert.deepEqual((await vault.list()).last,{});
});
