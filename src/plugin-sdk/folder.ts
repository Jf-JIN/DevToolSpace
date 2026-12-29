import { parsePluginPackage } from './package.ts';
import type { PluginPackage } from './types.ts';
export type PluginFiles=Record<string,string>;
export function pluginFolderFiles(pack:PluginPackage):PluginFiles {
  const {permissions,icon,...metadata}=pack.manifest;const files:PluginFiles={};
  if(icon)files['icon.svg']=icon;
  const views=pack.views.map(view=>{const prefix=`views/${view.id}/`;files[prefix+'index.html']=view.html;files[prefix+'style.css']=view.css;files[prefix+'main.js']=view.js;return{id:view.id,title:view.title,html:prefix+'index.html',css:[prefix+'style.css'],js:[prefix+'main.js']};});
  files['manifest.json']=JSON.stringify({...metadata,...(icon?{icon:'icon.svg'}:{}),views},null,2);files['permissions.json']=JSON.stringify(permissions,null,2);return files;
}
/** Folder metadata and permissions never contain executable JavaScript. */
export function parsePluginFolder(files:PluginFiles,knownPermissions:readonly string[]):PluginPackage {
  const read=(name:string)=>{if(!name||name.includes('\\')||name.startsWith('/')||name.split('/').some(part=>!part||part==='.'||part==='..')||/[:\0]/.test(name))throw new Error(`无效的插件相对路径: ${name}`);if(!Object.prototype.hasOwnProperty.call(files,name))throw new Error(`插件文件不存在: ${name}`);if(typeof files[name]!=='string')throw new Error('插件文件必须是文本');return files[name];};
  let manifest:Record<string,unknown>,permissions:unknown;
  try{manifest=JSON.parse(read('manifest.json'));permissions=JSON.parse(read('permissions.json'));}catch(error){throw new Error('插件清单或权限文件无效: '+String(error));}
  if('permissions'in manifest)throw new Error('权限请单独放在 permissions.json, 不要放入 manifest.json. ');
  if(!Array.isArray(manifest.views)||!manifest.views.length)throw new Error('manifest.json 需要声明 views 页面入口. ');
  const parts=(value:unknown,label:string)=>{if(typeof value==='string')value=[value];if(!Array.isArray(value)||!value.every(v=>typeof v==='string'))throw new Error(`${label}须为相对路径或路径数组. `);return(value as string[]).map(read).join(label==='JavaScript'?'\n;\n':'\n');};
  const views=manifest.views.map(raw=>{if(!raw||typeof raw!=='object')throw new Error('插件页面入口无效. ');const view=raw as Record<string,unknown>;return{id:view.id,title:view.title,html:typeof view.html==='string'?read(view.html):'',css:parts(view.css??[],'CSS'),js:parts(view.js??[],'JavaScript')};});
  const {views:_views,...metadata}=manifest;
  if(manifest.icon!==undefined){if(typeof manifest.icon!=='string'||!manifest.icon.endsWith('.svg'))throw new Error('插件图标请指定目录内的 SVG 文件. ');metadata.icon=read(manifest.icon);}
  return parsePluginPackage({schemaVersion:1,manifest:{...metadata,permissions},views},knownPermissions);
}
