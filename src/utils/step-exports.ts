import type { StepBody, WorkProject, WorkStep } from '../types/index';
const tokens=/\$\$\{[^}]*\}|\$\{([^}]+)\}/g;
export function outputReferences(text:string):{stepId:string;name:string}[] {
  return [...text.matchAll(tokens)].flatMap(m=>{const key=m[1]?.startsWith('steps.')?m[1].slice(6):'';const dot=key.lastIndexOf('.');return dot>0?[{stepId:key.slice(0,dot),name:key.slice(dot+1)}]:[];});
}
export function stepReferences(step:WorkStep,project:WorkProject) {
  const body=structuredClone(step.step_config.body);if('command'in body.config)delete body.config.execution_env;let text=JSON.stringify(body);const seen=new Set<string>();
  for(let i=0;i<16;i++){const keys=[...text.matchAll(tokens)].map(m=>m[1]).filter(k=>k&&k in project.variables&&!seen.has(k));if(!keys.length)break;for(const key of keys){seen.add(key);text+=project.variables[key];}}
  return outputReferences(text);
}
export function exportFields(body:StepBody):string[]{return body.type==='Upload'||body.type==='Download'?['local_path','remote_path']:['command','cwd','source.path','source.arguments','interpreter.executable'];}
export function exportFieldLabel(body:StepBody,field:string):string {
  return ({local_path:body.type==='Upload'?'本地源路径':'本地目标路径',remote_path:body.type==='Upload'?'远端目标路径':'远端源路径',command:'脚本文本',cwd:'工作目录','source.path':'脚本文件路径','source.arguments':'脚本参数','interpreter.executable':'解释器路径'}as Record<string,string>)[field]??field;
}
export function remapOutputReferences<T>(value:T,ids:Map<string,string>):T {
  function walk(value:unknown):unknown {
    if(typeof value==='string')return value.replace(tokens,(full,key:string|undefined)=>{if(!key?.startsWith('steps.'))return full;const dot=key.lastIndexOf('.'),source=key.slice(6,dot);return ids.has(source)?'${steps.'+ids.get(source)+key.slice(dot)+'}':full;});
    if(Array.isArray(value))return value.map(walk);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,walk(v)]));return value;
  }return walk(value)as T;
}
