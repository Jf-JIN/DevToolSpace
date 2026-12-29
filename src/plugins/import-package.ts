import {readZip} from '../utils/archive.ts';
import {parsePluginFolder,type PluginFiles} from '../plugin-sdk/folder.ts';
import {parsePluginPackage} from '../plugin-sdk/package.ts';
import type {PluginPackage} from '../plugin-sdk/types.ts';

function unique(packs:PluginPackage[]) {
  if(!packs.length||packs.length>16)throw new Error('Install 1–16 plugins at a time.');
  if(new Set(packs.map(p=>p.manifest.id)).size!==packs.length)throw new Error('Plugin IDs within one installation package must be unique.');
  return packs;
}
export function parsePluginJson(text:string,permissions:readonly string[]) {
  if(new TextEncoder().encode(text).length>16*1024*1024)throw new Error('Plugin import files cannot exceed 16 MiB.');
  let root:unknown;try{root=JSON.parse(text.replace(/^\uFEFF/,''));}catch{throw new Error('Plugin package is not valid JSON.');}
  const values=Array.isArray(root)?root:[root];
  if(!values.length||values.length>16)throw new Error('Install 1–16 plugins at a time.');
  return unique(values.map(value=>parsePluginPackage(value,permissions)));
}
/** Supports exported batches, root-level manifests, and a single enclosing folder. Never executes code. */
export async function parsePluginImport(bytes:Uint8Array,filename:string,permissions:readonly string[]):Promise<PluginPackage[]> {
  if(bytes.length>16*1024*1024)throw new Error('Plugin import files cannot exceed 16 MiB.');
  const decode=(value:Uint8Array)=>{try{return new TextDecoder('utf-8',{fatal:true}).decode(value);}catch{throw new Error('Plugin files must contain valid UTF-8 text.');}};
  if(!/\.zip$/i.test(filename)&&!(bytes[0]===80&&bytes[1]===75))return parsePluginJson(decode(bytes),permissions);
  const files=await readZip(bytes),paths=Object.keys(files).filter(name=>!name.split('/').includes('__MACOSX'));
  const roots=paths.filter(name=>name==='manifest.json'||name.endsWith('/manifest.json')).map(name=>name.slice(0,-'manifest.json'.length));
  if(!roots.length)throw new Error('No plugin manifest.json was found in the ZIP archive.');
  if(roots.length>16)throw new Error('Install 1–16 plugins at a time.');
  if(roots.some(root=>roots.some(other=>other!==root&&root.startsWith(other))))throw new Error('ZIP archive contains nested plugin manifests. Export built plugins instead of the entire source tree.');
  const packs=roots.map(root=>{
    const folder:PluginFiles=Object.create(null);
    for(const name of paths)if(name.startsWith(root))folder[name.slice(root.length)]=decode(files[name]);
    return parsePluginFolder(folder,permissions);
  });
  return unique(packs);
}
