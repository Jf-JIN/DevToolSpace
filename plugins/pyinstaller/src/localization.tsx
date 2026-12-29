import {createContext,useContext,useMemo,type ReactNode} from 'react';
import {createTranslator,type DevToolSpacePluginSDK,type TranslationValues} from '../../../plugin-tools/index';
import {useTranslation} from '../../../plugin-tools/ui/useTranslation';
import en from './locales/en-US.json';
import zh from './locales/zh-CN.json';
type Text=(source:string|undefined,values?:TranslationValues)=>string;
const Context=createContext<Text>(source=>source??'');
const aliases=new Map<string,string>();
for(const key of Object.keys(en)){for(const value of [zh[key as keyof typeof zh],en[key as keyof typeof en]])if(value&&!aliases.has(value.trim()))aliases.set(value.trim(),key);}
const slash=String.fromCharCode(92);
const escape=(s:string)=>Array.from(s,c=>'^$.*+?()[]{}|'.includes(c)||c===slash?slash+c:c).join('');
const patterns=Object.entries(zh).flatMap(([key,chinese])=>[chinese,en[key as keyof typeof en]].filter(text=>/\{\d+\}/.test(text)).map(text=>{
  const slots=[...text.matchAll(/\{(\d+)\}/g)].map(m=>Number(m[1])),prefix=text.split(/\{\d+\}/)[0];
  return {key,prefix,slots,regex:new RegExp('^'+text.split(/\{\d+\}/).map(escape).join('([\\s\\S]*?)')+'$')};
})).sort((a,b)=>b.prefix.length-a.prefix.length);
export function textFor(t:(key:string,values?:TranslationValues)=>string,source:string|undefined,values?:TranslationValues):string {
  if(!source)return source??'';const key=aliases.get(source.trim());if(key)return t(key,values);if(Object.prototype.hasOwnProperty.call(en,source))return t(source,values);
  for(const p of patterns){if(!source.startsWith(p.prefix))continue;const match=p.regex.exec(source);if(match){const parameters:unknown[]=[];p.slots.forEach((slot,i)=>{parameters[slot]=match[i+1];});return t(p.key,parameters);}}
  return t(source,values);
}
export function PluginLanguage({sdk,children}:{sdk:DevToolSpacePluginSDK;children:ReactNode}){
  const language=useMemo(()=>sdk.i18n?.createTranslator({messages:{'en-US':en,'zh-CN':zh}})??createTranslator({messages:{'en-US':en,'zh-CN':zh}},{getLocale:()=>({id:'zh-CN',name:'Chinese',nativeName:'简体中文',direction:'ltr'}),onLocaleChange:()=>()=>{}}),[sdk]);
  const {t,resolvedLocale,direction}=useTranslation(language);const tr:Text=(source,values)=>textFor(t,source,values);
  return <Context.Provider value={tr}><div lang={resolvedLocale} dir={direction} style={{display:'contents'}}>{children}</div></Context.Provider>;
}
export function usePluginText(){return useContext(Context);}
export function localizeOption<T extends {key:string;label:string;hint:string}>(definition:T,tr:Text):T{return {...definition,label:tr('option.'+definition.key+'.label'),hint:tr('option.'+definition.key+'.hint')};}
