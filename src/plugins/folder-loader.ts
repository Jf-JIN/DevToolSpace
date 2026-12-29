import { invoke } from '@tauri-apps/api/core';
import { desktop } from '../api/desktop';
import { parsePluginFolder, type PluginFiles } from '../plugin-sdk/folder';
import { PERMISSIONS } from './types';
export async function choosePluginFolder(bundled=false) {
  let selected:{path:string;files:PluginFiles}|null;
  if(desktop.isNative())selected=await invoke('read_plugin_directory',{bundled});
  else selected=await new Promise<{path:string;files:PluginFiles}|null>((resolve,reject)=>{
    const input=document.createElement('input');input.type='file';input.multiple=true;input.setAttribute('webkitdirectory','');
    input.oncancel=()=>resolve(null);input.onchange=async()=>{try{const files:PluginFiles={};const selected=Array.from(input.files??[]);let total=0;const root=selected[0]?.webkitRelativePath.split('/')[0]??'';for(const file of selected){total+=file.size;if(total>2*1024*1024)throw new Error('插件目录超过 2 MiB, 请选择构建产物目录, 避免包含 node_modules. ');files[file.webkitRelativePath.slice(root.length+1)]=await file.text();}resolve(selected.length?{path:root,files}:null);}catch(error){reject(error);}};input.click();
  });
  return selected?{path:selected.path,pack:parsePluginFolder(selected.files,Object.keys(PERMISSIONS))}:null;
}
