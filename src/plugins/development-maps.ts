import type { DeveloperDirectory } from './development';
export type DebugScript={name:string;sourceMap:string};
function localMap(input:Record<string,unknown>,scope:string):Record<string,unknown>{
  if(input.version!==3)throw new Error('Unsupported development Source Map');
  if(Array.isArray(input.sections))return{version:3,sections:input.sections.map(raw=>{const section=raw as {offset:unknown;map:Record<string,unknown>};return{offset:section.offset,map:localMap(section.map,scope)};})};
  return{...input,sourceRoot:'',sources:Array.isArray(input.sources)?input.sources.map(p=>scope+String(p).replace(/\\/g,'/').replace(/^(?:[a-z]+:)?\/*/i,'').replace(/\.\.\//g,'')):[]};
}
export function developmentScripts(directory:DeveloperDirectory,pluginId:string):Record<string,DebugScript>{
  const manifest=JSON.parse(directory.files['manifest.json']);const output:Record<string,DebugScript>={};
  for(const view of manifest.views){let line=0;const sections=[];const paths=typeof view.js==='string'?[view.js]:view.js??[];
    for(const file of paths){const text=directory.files[file]??'',scope=`devtoolspace-plugin://${pluginId}/`;
      let map:Record<string,unknown>;try{map=directory.maps[file+'.map']?localMap(JSON.parse(directory.maps[file+'.map']),scope):{version:3,sources:[scope+file],sourcesContent:[text],names:[],mappings:text.split('\n').map((_,i)=>i?'AACA':'AAAA').join(';')};}
      catch{map={version:3,sources:[scope+file],sourcesContent:[text],names:[],mappings:text.split('\n').map((_,i)=>i?'AACA':'AAAA').join(';')};}
      sections.push({offset:{line,column:0},map});line+=(text.match(/\n/g)?.length??0)+2;
    }output[view.id]={name:`devtoolspace-plugin://${pluginId}/${view.id}.js`,sourceMap:JSON.stringify({version:3,sections})};
  }return output;
}
