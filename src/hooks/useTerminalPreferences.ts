import { useSyncExternalStore } from 'react';
import { readCache, writeCache } from '../utils/cache';
const key = 'devtoolspace.terminal.v1';
type Preferences = { copyOnSelect: boolean; scriptWrap: boolean; terminalWrap: boolean };
const defaults: Preferences = { copyOnSelect:false, scriptWrap:true, terminalWrap:true };
function read(): Preferences { try { const value=JSON.parse(readCache(key)??'{}')??{};return {copyOnSelect:value.copyOnSelect===true,scriptWrap:value.scriptWrap!==false,terminalWrap:value.terminalWrap!==false}; } catch {return {...defaults};} }
let state=read();const listeners=new Set<()=>void>();
function hydrate(){state=read();listeners.forEach(fn=>fn());}
if(typeof window!=='undefined')window.addEventListener('desktop-cache-hydrated',hydrate);
function update(values: Partial<Preferences>){state={...state,...values};writeCache(key,JSON.stringify(state));listeners.forEach(fn=>fn());}
export function useTerminalPreferences(){const snapshot=useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>state);return {...snapshot,setCopyOnSelect:(copyOnSelect:boolean)=>update({copyOnSelect}),setScriptWrap:(scriptWrap:boolean)=>update({scriptWrap}),setTerminalWrap:(terminalWrap:boolean)=>update({terminalWrap}),reset:()=>update(defaults)};}
