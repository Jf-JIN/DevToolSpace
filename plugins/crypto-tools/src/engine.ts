import { createSHA1,createSHA224,createSHA256,createSHA384,createSHA512,createSHA3,createMD5,createRIPEMD160,createSM3,createBLAKE2b,createBLAKE3,createXXHash64,createXXHash128,createCRC32,createHMAC,argon2id,argon2i,argon2d,argon2Verify,pbkdf2, type IHasher } from 'hash-wasm';
import { gcm, cbc } from '@noble/ciphers/aes.js';
import { algorithmName,hmacSupported,type Output,type Encoding } from './catalog.ts';
import {decode,encode,utf8,randomBytes} from './encoding.ts';
export function hasher(name:string):Promise<IHasher> {
  switch(algorithmName(name)) {
    case 'SHA-1':return createSHA1();case 'SHA-224':return createSHA224();case 'SHA-256':return createSHA256();case 'SHA-384':return createSHA384();case 'SHA-512':return createSHA512();
    case 'SHA3-224':return createSHA3(224);case 'SHA3-256':return createSHA3(256);case 'SHA3-384':return createSHA3(384);case 'SHA3-512':return createSHA3(512);
    case 'MD5':return createMD5();case 'RIPEMD-160':return createRIPEMD160();case 'SM3':return createSM3();case 'BLAKE2b-512':return createBLAKE2b(512);case 'BLAKE3':return createBLAKE3();case 'xxHash64':return createXXHash64();case 'xxHash128':return createXXHash128();case 'CRC32':return createCRC32();
  }
}
export async function hash(algorithm:string,data:Uint8Array,output:Output='hex') {return encode((await hasher(algorithm)).update(data).digest('binary'),output);}
export async function hmac(algorithm:string,key:Uint8Array,data:Uint8Array,output:Output='hex') {
  if(!hmacSupported(algorithmName(algorithm)))throw new Error('此算法不提供 HMAC，请选择 SHA、MD5、RIPEMD、SM3 或 BLAKE2b');
  return encode((await createHMAC(hasher(algorithm),key)).update(data).digest('binary'),output);
}
export type ArgonOptions={variant:'argon2id'|'argon2i'|'argon2d';memory:number;iterations:number;parallelism:number;length:number;salt:string};
export function validateArgon(p:Pick<ArgonOptions,'memory'|'iterations'|'parallelism'|'length'>) {
  for(const n of Object.values(p))if(!Number.isInteger(n))throw new Error('Argon2 参数必须是整数');
  if(p.parallelism<1||p.parallelism>16||p.memory<8*p.parallelism||p.memory>262144||p.iterations<1||p.iterations>20||p.length<4||p.length>128)throw new Error('Argon2 范围：内存 8×并行度–262144 KiB，次数 1–20，并行度 1–16，输出 4–128 字节');
}
export async function argon(password:string,p:ArgonOptions) {
  validateArgon({memory:p.memory,iterations:p.iterations,parallelism:p.parallelism,length:p.length});const salt=p.salt?decode(p.salt,'hex'):randomBytes(16);if(salt.length<8||salt.length>64)throw new Error('盐长度应为 8–64 字节');
  const fn={argon2id,argon2i,argon2d}[p.variant];if(!fn)throw new Error('Argon2 变体无效');
  return fn({password: utf8(password),salt,memorySize:p.memory,iterations:p.iterations,parallelism:p.parallelism,hashLength:p.length,outputType:'encoded'});
}
export async function verifyArgon(password:string,encoded:string) {
  const m=/^\$(argon2id|argon2i|argon2d)\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/.exec(encoded.trim());
  if(!m)throw new Error('需要有效的 Argon2 v19 PHC 字符串');
  validateArgon({memory:Number(m[2]),iterations:Number(m[3]),parallelism:Number(m[4]),length:Math.floor(m[6].length*6/8)});
  if(m[5].length<11||m[5].length>86)throw new Error('Argon2 盐长度无效');
  return argon2Verify({password:utf8(password),hash:encoded.trim()});
}
export type AesMode='secure-gcm'|'legacy-gcm'|'legacy-cbc'|'raw-gcm';
export type AesOptions={mode:AesMode;key:string;keyEncoding:'hex'|'base64';aad:string};
const join=(...arrays:Uint8Array[])=>{const out=new Uint8Array(arrays.reduce((n,a)=>n+a.length,0));let i=0;for(const a of arrays){out.set(a,i);i+=a.length;}return out;};
async function legacyKey(key:string,cbcMode=false) {return decode(cbcMode?await hmac('SHA-256',utf8(key),utf8('FixedSaltForDerivation_v1')):await hash('SHA-256',utf8(key)),'hex');}
const header=(mode:string,salt:string,iterations:number,aad:string)=>JSON.stringify({v:1,mode,kdf:mode==='secure-gcm'?'PBKDF2-SHA256':'raw',iterations,salt,aad});
export async function aesEncrypt(plain:string,p:AesOptions):Promise<string> {
  if(!p.key)throw new Error('请填写密钥');
  if(p.mode==='legacy-gcm'||p.mode==='legacy-cbc') {
    if(p.aad)throw new Error('旧格式不支持附加认证数据');
    const key=await legacyKey(p.key,p.mode==='legacy-cbc');try {const iv=randomBytes(p.mode==='legacy-cbc'?16:12);return encode(join(iv,p.mode==='legacy-cbc'?cbc(key,iv).encrypt(utf8(plain)):gcm(key,iv).encrypt(utf8(plain))),p.mode==='legacy-cbc'?'base64':'hex');}finally{key.fill(0);}
  }
  const salt=p.mode==='secure-gcm'?randomBytes(16):new Uint8Array(), iterations=p.mode==='secure-gcm'?600000:0;
  const key=p.mode==='secure-gcm'?await pbkdf2({password:utf8(p.key),salt,iterations,hashLength:32,hashFunction:createSHA256(),outputType:'binary'}):decode(p.key,p.keyEncoding);
  try {if(![16,24,32].includes(key.length))throw new Error('原始 AES 密钥需要 16、24 或 32 字节');const nonce=randomBytes(12),salt64=encode(salt,'base64');const ciphertext=gcm(key,nonce,utf8(header(p.mode,salt64,iterations,p.aad))).encrypt(utf8(plain));return 'DTS1.'+encode(utf8(JSON.stringify({v:1,mode:p.mode,iterations,salt:salt64,aad:p.aad,nonce:encode(nonce,'base64'),data:encode(ciphertext,'base64')})),'base64');}finally{key.fill(0);}
}
export async function aesDecrypt(text:string,p:AesOptions):Promise<string> {
  if(!p.key)throw new Error('请填写密钥');
  if(text.trim().startsWith('DTS1.')) {
    const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(decode(text.trim().slice(5),'base64')));
    if(raw.v!==1||!['secure-gcm','raw-gcm'].includes(raw.mode)||typeof raw.aad!=='string'||raw.aad.length>65536)throw new Error('加密数据版本或参数无效');
    const salt=decode(raw.salt,'base64'),nonce=decode(raw.nonce,'base64'),data=decode(raw.data,'base64');
    if(nonce.length!==12||data.length<16||!Number.isInteger(raw.iterations)||(raw.mode==='secure-gcm'&&(salt.length!==16||raw.iterations<100000||raw.iterations>2000000))||(raw.mode==='raw-gcm'&&(salt.length!==0||raw.iterations!==0)))throw new Error('加密数据参数无效');
    const key=raw.mode==='secure-gcm'?await pbkdf2({password:utf8(p.key),salt,iterations:raw.iterations,hashLength:32,hashFunction:createSHA256(),outputType:'binary'}):decode(p.key,p.keyEncoding);
    try {return new TextDecoder('utf-8',{fatal:true}).decode(gcm(key,nonce,utf8(header(raw.mode,raw.salt,raw.iterations,raw.aad))).decrypt(data));}finally{key.fill(0);}
  }
  if(p.mode!=='legacy-gcm'&&p.mode!=='legacy-cbc')throw new Error('需要 DTS1 数据；旧数据请选择对应兼容格式');
  if(p.aad)throw new Error('旧格式不支持附加认证数据');
  const data=decode(text,p.mode==='legacy-cbc'?'base64':'hex'),ivSize=p.mode==='legacy-cbc'?16:12;if(data.length<ivSize+16)throw new Error('密文长度不足');
  const key=await legacyKey(p.key,p.mode==='legacy-cbc');try{return new TextDecoder('utf-8',{fatal:true}).decode(p.mode==='legacy-cbc'?cbc(key,data.slice(0,ivSize)).decrypt(data.slice(ivSize)):gcm(key,data.slice(0,ivSize)).decrypt(data.slice(ivSize)));}finally{key.fill(0);}
}
export type FileInput={name:string;blob:Blob};
export type FileDigest={path:string;size:number;digest:string};
export function folderManifest(algorithm:string,entries:FileDigest[]):string {
  const paths=new Set<string>(); const sorted=entries.map(e=>{if(!e.path||e.path.startsWith('/')||e.path.split('/').some(s=>s==='..'||s==='.'||!s)||paths.has(e.path))throw new Error('文件相对路径无效或重复');paths.add(e.path);return e;}).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return JSON.stringify({format:'DevToolSpace-folder-hash-v1',algorithm:algorithmName(algorithm),files:sorted})+'\n';
}
export async function hashFiles(algorithm:string,files:FileInput[],folder:boolean,progress:(done:number,total:number)=>void=()=>{},output:Output='hex') {
  if(files.length>100000)throw new Error('文件数量超过 100000');
  const total=files.reduce((n,f)=>n+f.blob.size,0),entries:FileDigest[]=[];let done=0;
  for(const file of files) {const h=await hasher(algorithm);for(let i=0;i<file.blob.size;i+=1024*1024){const bytes=new Uint8Array(await file.blob.slice(i,i+1024*1024).arrayBuffer());h.update(bytes);done+=bytes.length;progress(done,total);}entries.push({path:file.name,size:file.blob.size,digest:h.digest()});}
  // The canonical manifest always uses lowercase hex, independent of display.
  const manifest=folder?folderManifest(algorithm,entries):undefined,overall=manifest?await hash(algorithm,utf8(manifest),output):null;
  return {algorithm:algorithmName(algorithm),encoding:output,overall,files:entries.map(e=>({...e,digest:output==='hex'?e.digest:encode(decode(e.digest,'hex'),output)})),manifest};
}
export type Job = {type:'hash'|'hmac';algorithm:string;text:string;encoding:Encoding;output:Output;key?:string;keyEncoding?:Encoding}|{type:'argon';password:string;options:ArgonOptions}|{type:'verify';password:string;encoded:string}|{type:'encrypt'|'decrypt';text:string;options:AesOptions}|{type:'files';algorithm:string;files:FileInput[];folder:boolean;output?:Output};
export async function execute(job:Job,progress?:(done:number,total:number)=>void):Promise<unknown> {
  switch(job.type){case 'hash':return hash(job.algorithm,decode(job.text,job.encoding),job.output);case 'hmac':return hmac(job.algorithm,decode(job.key??'',job.keyEncoding),decode(job.text,job.encoding),job.output);case 'argon':return argon(job.password,job.options);case 'verify':return (await verifyArgon(job.password,job.encoded))?'验证成功':'验证失败';case 'encrypt':return aesEncrypt(job.text,job.options);case 'decrypt':return aesDecrypt(job.text,job.options);case 'files':return hashFiles(job.algorithm,job.files,job.folder,progress,job.output);}
}
