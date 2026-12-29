import {localizeOption,usePluginText} from './localization';
import { useState } from 'react';
import type { DevToolSpacePluginSDK } from '../../../plugin-tools/index';
import { CapabilityButton } from './access';
import { Modal, PathInput, Rows, errorMessage } from './controls';
import { validateOptionValue, type BuildPlatform } from './model';
import type { OptionDefinition } from './options';
export function OptionValuesEditor({definition,values,sdk,onClose,onSave}: {definition:OptionDefinition;values:string[];platform:BuildPlatform;sdk:DevToolSpacePluginSDK;onClose():void;onSave(values:string[]):void}){
  const tr=usePluginText();
  definition=localizeOption(definition,tr);

 const [draft,setDraft]=useState(values),[error,setError]=useState('');
 const mapping=['include-data-files','include-data-dir'].includes(definition.key);
 const update=(i:number,s:string)=>{setDraft(old=>old.map((v,n)=>n===i?s:v));setError('');};
 const addPath=async(kind:'file'|'directory')=>{try{const path=await sdk.ui.pickPath(kind);if(path)setDraft(old=>[...old,path+'=./']);}catch(e){setError(errorMessage(e));}};
 return <Modal title={tr("编辑{0}", [tr(definition.label)])} wide onClose={onClose} footer={<><span className="pi-muted" title={tr(definition.hint)}>--{definition.key} [{draft.length}]</span><button type="button" onClick={onClose}>{tr("取消")}</button><button type="button" className="primary" onClick={()=>{try{validateOptionValue(definition.key,draft);onSave(draft);}catch(e){setError(errorMessage(e));}}}>{tr("应用")}</button></>}>
  {error&&<div className="pi-alert error" role="alert">{tr(error)}</div>}
  {mapping?<>
   {draft.map((raw,i)=>{const [source='',target='',pattern]=raw.split('=');const set=(a:string,b:string,c=pattern)=>update(i,a+'='+b+(c!==undefined?'='+c:''));return <div className="pi-resource-row" key={i}>
    <PathInput sdk={sdk} onError={e=>setError(errorMessage(e))} label={tr("{0}源 {1}", [tr(definition.label), i+1])} kind={definition.key==='include-data-dir'?'directory':'file'} value={source} onChange={s=>set(s,target)}/>
    <div className="pi-row"><input aria-label={tr("{0}目标 {1}", [tr(definition.label), i+1])} title={tr("分发目录内的相对路径; 支持目录尾部斜线.")} value={target} onChange={e=>set(source,e.target.value)}/><button type="button" aria-label={tr("删除映射 {0}", [i+1])} onClick={()=>setDraft(old=>old.filter((_,n)=>n!==i))}>×</button></div>
    {definition.key==='include-data-files'&&<input aria-label={tr("递归匹配模式 {0}", [i+1])} placeholder={tr("递归匹配模式(可选)")} value={pattern??''} title={tr("对应 SOURCE=TARGET=PATTERN 的第三段; 留空使用普通文件映射.")} onChange={e=>update(i,source+'='+target+(e.target.value?'='+e.target.value:''))}/>}
   </div>;})}
   <div className="pi-actions pi-wrap"><button type="button" onClick={()=>setDraft(old=>[...old,'=./'])}>{tr("＋ 添加映射")}</button><CapabilityButton permission="ui.dialogs" type="button" onClick={()=>void addPath('file')}>{tr("选择文件")}</CapabilityButton><CapabilityButton permission="ui.dialogs" type="button" onClick={()=>void addPath('directory')}>{tr("选择文件夹")}</CapabilityButton></div>
  </>:<Rows label={tr(definition.label)} values={draft} onChange={setDraft} kind={definition.path} sdk={sdk} onError={e=>setError(errorMessage(e))}/>}
 </Modal>;
}
