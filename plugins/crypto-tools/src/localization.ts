import {createTranslator,type DevToolSpacePluginSDK,type TranslationValues} from '../../../plugin-tools/index';
import en from './locales/en-US.json';
import zh from './locales/zh-CN.json';
// Only this plugin's existing source labels are bridged; public pack keys are English.
const sourceKeys=new Map(Object.entries(zh).map(([key,value])=>[value,key]));
export function pluginLanguage(sdk:DevToolSpacePluginSDK){return sdk.i18n?.createTranslator({messages:{'en-US':en,'zh-CN':zh}})??createTranslator({messages:{'en-US':en,'zh-CN':zh}},{getLocale:()=>({id:'zh-CN',name:'Chinese',nativeName:'简体中文',direction:'ltr'}),onLocaleChange:()=>()=>{}});}
export function translateSource(t:(key:string,values?:TranslationValues)=>string,source:string,values?:TranslationValues):string {
  const key=sourceKeys.get(source)??source;if(key!==source||Object.prototype.hasOwnProperty.call(en,key))return t(key,values);
  for(const [pattern,key] of [
    [/^不支持的算法：(.*)。请选择列表中的算法。$/,'Unsupported algorithm: {0}. Choose an algorithm from the list.'],
    [/^超过有符号 (\d+) 位整数范围$/,'Value exceeds the signed {0}-bit integer range'],
    [/^此单位最多支持 (\d+) 位小数$/,'This unit supports at most {0} fractional digits'],
  ] as const){const match=pattern.exec(source);if(match)return t(key,[match[1]]);}
  return t(key,values);
}
