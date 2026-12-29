import {invoke} from '@tauri-apps/api/core';
import {desktop} from '../api/desktop';
export type PluginImportFile={path:string;contents:Uint8Array};
export async function choosePluginImportFile():Promise<PluginImportFile|null> {
  if(desktop.isNative()){
    const file=await invoke<{path:string;contents:number[]}|null>('import_plugin_file');
    return file?{path:file.path,contents:new Uint8Array(file.contents)}:null;
  }
  return new Promise((resolve,reject)=>{
    const input=document.createElement('input');input.type='file';input.accept='.zip,.json,application/zip,application/json';input.hidden=true;
    const finish=()=>input.remove();
    input.oncancel=()=>{finish();resolve(null);};
    input.onchange=async()=>{try{const file=input.files?.[0];if(!file){resolve(null);return;}if(file.size>16*1024*1024)throw new Error('Plugin import files cannot exceed 16 MiB.');resolve({path:file.name,contents:new Uint8Array(await file.arrayBuffer())});}catch(error){reject(error);}finally{finish();}};
    document.body.append(input);input.click();
  });
}
