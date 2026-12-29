import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { desktop } from '../api/desktop';
import { PluginDevelopment, type DeveloperDirectory } from './development';
import type { PluginService } from './service';
export const developmentHost={
  available:()=>desktop.isNative(),
  choose:()=>invoke<DeveloperDirectory|null>('choose_plugin_development_directory'),
  refresh:(token:string,force:boolean)=>invoke<DeveloperDirectory|null>('refresh_plugin_development_directory',{token,force}),
  forget:(token:string)=>desktop.isNative()?invoke<void>('forget_plugin_development_directory',{token}):Promise.resolve(),
  tools:(label?:string)=>invoke<void>('open_plugin_developer_tools',{label:label??null}),
};
export async function chooseDevelopmentDirectory():Promise<DeveloperDirectory|null>{
  if(!developmentHost.available())throw new Error('Development directories require the desktop application.');
  return developmentHost.choose();
}
export const forgetDevelopmentDirectory=(token:string)=>developmentHost.forget(token);
export function openDeveloperTools(label?:string){if(!developmentHost.available())return Promise.reject(new Error("Use your browser's developer tools to inspect plugin frames."));return developmentHost.tools(label);}
export function usePluginDevelopment(service:PluginService){
  const controller=useMemo(()=>new PluginDevelopment(service,{refresh:(token,force)=>developmentHost.refresh(token,force),forget:forgetDevelopmentDirectory}),[service]);
  const snapshot=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  useEffect(()=>{controller.activate();const timer=setInterval(()=>controller.tick(),900);return()=>{clearInterval(timer);controller.dispose();};},[controller]);
  return{controller,snapshot};
}
