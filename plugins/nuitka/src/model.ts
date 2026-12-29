import { OPTIONS, OPTION_BY_KEY } from './options.ts';
export type CommandShell='cmd'|'powershell'|'sh';
export type BuildPlatform='windows'|'linux'|'macos';
export type OptionValue=boolean|string|string[];
export type NuitkaConfig={schemaVersion:1;mode:'quick'|'fine';platform:BuildPlatform;shell:CommandShell;python:string;launcher:{kind:'python'|'executable';executable:string;args:string[]};cwd:string;inputs:string[];options:Record<string,OptionValue>;runArgs:string[];pendingVariables?:string[]};
export type ImportIssue={code:string;message:string;value?:string};
export type ParsedNuitka={config:NuitkaConfig;issues:ImportIssue[];variables:Record<string,string>;unresolved:string[];source:string};
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
export const QUICK_KEYS=new Set(['mode','output-filename','output-dir','windows-console-mode','macos-app-console-mode','linux-app-console-mode','windows-icon-from-ico','macos-app-icon','linux-app-icon','remove-output','assume-yes-for-downloads','enable-plugins','include-data-files','include-data-dir','include-package','include-module']);
export const QUERY_KEYS=['help','version','plugin-list','list-package-data','list-package-dlls','list-package-exe','list-distribution-metadata','container-command','create-environment-from-report','clean-cache'];
export function newNuitkaConfig(platform:BuildPlatform='windows'):NuitkaConfig{return {schemaVersion:1,mode:'quick',platform,shell:platform==='windows'?'powershell':'sh',python:'',launcher:{kind:'python',executable:'',args:[]},cwd:'',inputs:[],options:{},runArgs:[]};}
export function isNuitkaDraft(value:unknown):value is NuitkaConfig{
 if(!value||typeof value!=='object')return false;const c=value as NuitkaConfig;
 const text=(v:unknown,limit=8192):v is string=>typeof v==='string'&&v.length<=limit&&!v.includes('\0');
 const list=(v:unknown,limit=200):v is string[]=>Array.isArray(v)&&v.length<=limit&&v.every(x=>text(x));
 if(c.schemaVersion!==1||!['quick','fine'].includes(c.mode)||!['windows','linux','macos'].includes(c.platform)||!['cmd','powershell','sh'].includes(c.shell))return false;
 if(![c.python,c.cwd].every(x=>text(x,4096))||!list(c.inputs)||!list(c.runArgs))return false;
 if(!c.launcher||!['python','executable'].includes(c.launcher.kind)||!text(c.launcher.executable,4096)||!list(c.launcher.args,64))return false;
 if(c.pendingVariables!==undefined&&!list(c.pendingVariables))return false;
 if(!c.options||typeof c.options!=='object'||Array.isArray(c.options))return false;
 return Object.entries(c.options).every(([key,v])=>own(OPTION_BY_KEY,key)&&(OPTION_BY_KEY[key].kind==='flag'?typeof v==='boolean':['list','mapping','repeat-choice'].includes(OPTION_BY_KEY[key].kind)?list(v):text(v)));
}
export function optionText(c:NuitkaConfig,key:string){return typeof c.options[key]==='string'?c.options[key] as string:'';}
export function optionList(c:NuitkaConfig,key:string){return Array.isArray(c.options[key])?c.options[key] as string[]:[];}
export function setOption(c:NuitkaConfig,key:string,value:OptionValue|undefined){
 if(value===undefined||value===false)delete c.options[key];else c.options[key]=value;
 if(value===true){const opposite:Record<string,string>={'follow-imports':'nofollow-imports','nofollow-imports':'follow-imports','container-isolated':'container-no-isolated','container-no-isolated':'container-isolated',help:'version',version:'help'};if(opposite[key])delete c.options[opposite[key]];}
}
export function hasPendingValue(value:string,names:readonly string[]=[]){const refs=[...value.matchAll(/%(~[a-zA-Z]*[0-9])|%([^%\r\n]+)%|!([^!\r\n]+)!|\$\{([^}]+)\}|\$(env:\w+|[a-zA-Z_]\w*)/g)].map(m=>m.slice(1).find(Boolean)?.replace(/^env:/i,''));return names.some(n=>refs.includes(n.replace(/^env:/i,'')));}
export function validateDataMapping(value:string){
 const parts=value.split('=');if(parts.length<2||parts.length>3||parts.some(p=>!p.trim()))throw Error('数据映射格式应为 源路径=目标相对路径, 递归文件可再加 =匹配模式. ');
 const target=parts[1].replace(/\\/g,'/');if(/^(?:\/|[a-zA-Z]:)/.test(target)||target.split('/').includes('..'))throw Error('数据文件目标必须在分发目录内, 不能为绝对路径或包含 ... ');return parts;
}
export function validateOptionValue(key:string,value:OptionValue,pending:readonly string[]=[],allowPending=false){
 const def=own(OPTION_BY_KEY,key)?OPTION_BY_KEY[key]:undefined;if(!def)throw Error(`Nuitka 不支持参数 --${key}. `);
 if(def.kind==='flag'){if(typeof value!=='boolean')throw Error(`--${key} 不接受参数值. `);return;}
 if(def.kind==='list'?!Array.isArray(value):typeof value!=='string')throw Error(`--${key} 参数类型不正确. `);
 for(const item of Array.isArray(value)?value:[String(value)]){
  if(typeof item!=='string'||/[\0\r\n]/.test(item))throw Error(`--${key} 包含无效字符. `);
  if(allowPending&&hasPendingValue(item,pending))continue;
  if(!item&&key!=='module-force-namespace')throw Error(`--${key} 需要非空参数值. `);
  if(def.choices&&!def.choices.includes(item))throw Error(`--${key} 的值应为 ${def.choices.join(' / ')}. `);
  if(key==='jobs'&&(!/^-?\d+$/.test(item)||Number(item)===0))throw Error('--jobs 应为非零整数; 负值表示 CPU 数减去该值. ');
  if(key==='onefile-child-grace-time'&&item!=='infinity'&&!/^\d+$/.test(item))throw Error('单文件退出宽限时间应为毫秒整数或 infinity. ');
  if(['file-version','product-version'].includes(key)&&(!/^\d+(?:\.\d+){0,3}$/.test(item)||item.split('.').some(p=>Number(p)>65535)))throw Error(`--${key} 应为最多四段的数字版本, 每段为 0–65535. `);
  if(['include-data-files','include-data-dir'].includes(key)){const parts=validateDataMapping(item);if(key==='include-data-dir'&&parts.length!==2)throw Error('目录映射只接受 源目录=目标目录. ');}
  if(['force-runtime-environment-variable','module-parameter','gi-version','report-user-provided','container-shared-path'].includes(key)&&!/^.+=[^]*$/.test(item))throw Error(`--${key} 需要 NAME=VALUE 格式. `);
  if(key==='windows-icon-from-ico'&&item.includes('#')&&!/#[1-9]\d*$/.test(item))throw Error('ICO 图标索引格式为 路径#正整数. ');
 }
}
export function validateNuitka(c:NuitkaConfig,allowPending=false){
 if(!isNuitkaDraft(c))throw Error('Nuitka 配置格式不正确. ');
 for(const s of [c.python,c.cwd,c.launcher.executable,...c.launcher.args,...c.inputs,...c.runArgs])if(/[\0\r\n]/.test(s))throw Error('路径与运行参数不能包含换行或空字符. ');
 for(const [key,value]of Object.entries(c.options))validateOptionValue(key,value,c.pendingVariables,allowPending);
 const mains=optionList(c,'main');if(c.inputs.length>1)throw Error('位置入口只接受一个文件, 多入口请使用 --main. ');
 if(c.inputs.some(s=>!s.trim()))throw Error('请填写入口文件或移除空白项. ');
 if(c.inputs.length&&mains.length)throw Error('请在位置入口和 --main 多入口之间选择一种. ');
 if(!c.inputs.length&&!mains.length&&!c.options.project&&!QUERY_KEYS.some(k=>Boolean(c.options[k])))throw Error('请选择入口脚本或包目录, 或使用 --main / --project. ');
 if(c.runArgs.length&&(!c.options.run||!c.inputs.length))throw Error('程序运行参数需要启用 --run, 并使用位置入口文件. ');
 for(const pair of [['follow-imports','nofollow-imports'],['container-isolated','container-no-isolated'],['help','version']])if(c.options[pair[0]]&&c.options[pair[1]])throw Error(`--${pair[0]} 和 --${pair[1]} 不能同时启用. `);
 const mode=optionText(c,'mode');if(['standalone','onefile','app','app-dist'].includes(mode)&&c.options['nofollow-imports'])throw Error('独立分发模式不能禁用全部导入跟随. ');
 if(['module','package'].includes(mode)&&c.options['output-filename'])throw Error('扩展模块模式不能指定 --output-filename. ');
 const enabled=optionList(c,'enable-plugins').flatMap(s=>s.split(',')),disabled=optionList(c,'disable-plugins').flatMap(s=>s.split(','));if(enabled.some(x=>disabled.includes(x)))throw Error('同一个 Nuitka 插件不能同时启用和禁用. ');
 if(!allowPending){const values=[c.python,c.cwd,...c.launcher.args,...c.inputs,...c.runArgs,...Object.values(c.options).flatMap(v=>Array.isArray(v)?v:typeof v==='string'?[v]:[])];const unresolved=c.pendingVariables?.filter(n=>values.some(v=>hasPendingValue(v,[n])));if(unresolved?.length)throw Error(`请先补全变量: ${unresolved.join(', ')}. `);}
}
export function nuitkaArgv(c:NuitkaConfig){validateNuitka(c);const args:string[]=[];for(const def of OPTIONS){const value=c.options[def.key];if(value===undefined||value===false)continue;if(def.kind==='flag')args.push('--'+def.key);else for(const item of Array.isArray(value)?value:[String(value)])args.push('--'+def.key+'='+item);}if(c.inputs.length){if(c.inputs[0].startsWith('-'))args.push('--');args.push(...c.inputs);}args.push(...c.runArgs);return args;}
export function displayName(c:NuitkaConfig){return optionText(c,'output-filename')||(c.inputs[0]??optionList(c,'main')[0]??'app').replace(/\\/g,'/').split('/').pop()?.replace(/\.[^.]+$/,'')||'app';}
