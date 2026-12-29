import type { Encoding, Output } from './catalog.ts';
export const utf8 = (text:string) => new TextEncoder().encode(text);
export function encode(bytes:Uint8Array, output:Output = 'hex'):string {
  if (output === 'base64') { let binary=''; for(let i=0;i<bytes.length;i+=8192) binary+=String.fromCharCode(...bytes.subarray(i,i+8192)); return btoa(binary); }
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join(''); return output==='HEX'?hex.toUpperCase():hex;
}
export function decode(value:string, encoding:Encoding = 'utf8'):Uint8Array {
  if(encoding==='utf8') return utf8(value);
  if(encoding==='hex') { const hex=value.trim().replace(/^0x/i,'').replace(/\s/g,''); if(!/^(?:[\da-f]{2})*$/i.test(hex))throw new Error('Hex 必须是完整字节（偶数个十六进制字符）'); return Uint8Array.from(hex.match(/../g)??[],s=>parseInt(s,16)); }
  if(encoding==='base64') { const text=value.trim(); if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text))throw new Error('Base64 格式无效（使用标准 Base64 和补位）'); return Uint8Array.from(atob(text),c=>c.charCodeAt(0)); }
  const bytes=new Uint8Array(encoding.startsWith('int32')?4:8), view=new DataView(bytes.buffer), le=encoding.endsWith('le');
  if(encoding.startsWith('float64')) { const n=Number(value); if(!value.trim()||!Number.isFinite(n))throw new Error('需要有限数值'); view.setFloat64(0,n,le); }
  else { if(!/^[+-]?\d+$/.test(value.trim()))throw new Error('需要十进制整数'); const n=BigInt(value.trim()); const bits=BigInt(bytes.length*8); if(n<-(1n<<(bits-1n))||n>=(1n<<(bits-1n)))throw new Error(`超过有符号 ${bits} 位整数范围`); if(bytes.length===4)view.setInt32(0,Number(n),le);else view.setBigInt64(0,n,le); }
  return bytes;
}
export function randomBytes(length:number):Uint8Array {
  if(!Number.isInteger(length)||length<1||length>65536)throw new Error('随机字节数范围为 1–65536');
  if(!globalThis.crypto?.getRandomValues)throw new Error('系统安全随机数不可用'); return crypto.getRandomValues(new Uint8Array(length));
}
export function uuid(hyphens=true):string { const bytes=randomBytes(16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;const h=encode(bytes);return hyphens?`${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`:h; }
export function ulid(now=Date.now()):string {
  if(!Number.isSafeInteger(now)||now<0||now>281474976710655)throw new Error('ULID 时间超出 48 位范围');
  let value=BigInt(now); for(const b of randomBytes(10))value=(value<<8n)|BigInt(b);
  const alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ'; let text='';for(let i=0;i<26;i++){text=alphabet[Number(value&31n)]+text;value>>=5n;}return text;
}
export function randomInteger(minimum:string,maximum:string):string {
  const min=BigInt(minimum), max=BigInt(maximum), range=max-min+1n; if(range<1n||range>(1n<<256n))throw new Error('整数区间无效或超过 256 位');
  const bits=(range-1n).toString(2).length, length=Math.ceil(bits/8), mask=(1n<<BigInt(bits))-1n;
  for(;;){let n=0n;for(const b of randomBytes(length))n=(n<<8n)|BigInt(b);n&=mask;if(n<range)return String(min+n);}
}
