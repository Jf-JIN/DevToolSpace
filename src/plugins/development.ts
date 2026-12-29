import type { PluginGrant, PluginPackage } from './types';
import type { PluginService } from './service';
import { parsePluginFolder } from '../plugin-sdk/folder.ts';
import { CORE_PERMISSIONS } from '../plugin-sdk/permissions.ts';
import { developmentScripts, type DebugScript } from './development-maps.ts';
export type DeveloperDirectory = { token: string; path: string; revision: string; files: Record<string,string>; maps: Record<string,string> };
export type DeveloperSource = { directory: DeveloperDirectory; watching: boolean; error: string; pending?: { pack: PluginPackage; directory: DeveloperDirectory }; debug: Record<string,DebugScript>; updatedAt: number };
export type DeveloperTransport = { refresh(token:string,force:boolean):Promise<DeveloperDirectory|null>; forget(token:string):Promise<void> };
export class PluginDevelopment {
  private snapshot: {enabled:boolean;sources:Record<string,DeveloperSource>}={enabled:false,sources:{}};
  private listeners=new Set<()=>void>();private running=new Set<string>();private forceQueued=new Set<string>();private disposed=false;
  private service:PluginService;private transport:DeveloperTransport;
  constructor(service:PluginService,transport:DeveloperTransport){this.service=service;this.transport=transport;}
  getSnapshot=()=>this.snapshot;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return()=>{this.listeners.delete(listener);};};
  private publish(sources=this.snapshot.sources){this.snapshot={...this.snapshot,sources};this.listeners.forEach(fn=>fn());}
  setEnabled(enabled:boolean){this.snapshot={...this.snapshot,enabled};this.publish();if(enabled)for(const id of Object.keys(this.snapshot.sources))void this.refresh(id,true);}
  activate(){this.disposed=false;}
  attach(pluginId:string,directory:DeveloperDirectory){
    const old=this.snapshot.sources[pluginId];if(old&&old.directory.token!==directory.token)void this.transport.forget(old.directory.token).catch(()=>undefined);
    this.publish({...this.snapshot.sources,[pluginId]:{directory,watching:true,error:'',debug:developmentScripts(directory,pluginId),updatedAt:Date.now()}});
  }
  detach(pluginId:string){const source=this.snapshot.sources[pluginId];if(!source)return;const next={...this.snapshot.sources};delete next[pluginId];this.publish(next);void this.transport.forget(source.directory.token).catch(()=>undefined);}
  watch(pluginId:string,watching:boolean){const source=this.snapshot.sources[pluginId];if(source){this.publish({...this.snapshot.sources,[pluginId]:{...source,watching}});if(watching)void this.refresh(pluginId,true);}}
  async refresh(pluginId:string,force=false){
    const source=this.snapshot.sources[pluginId];if(!this.snapshot.enabled||!source)return;if(this.running.has(pluginId)){if(force)this.forceQueued.add(pluginId);return;}
    this.running.add(pluginId);const token=source.directory.token;
    try{
      const directory=await this.transport.refresh(token,force);
      if(this.disposed||!this.snapshot.enabled||this.snapshot.sources[pluginId]?.directory.token!==token||!this.service.get(pluginId)?.enabled||!force&&!this.snapshot.sources[pluginId].watching)return;
      if(!directory)return;
      const pack=parsePluginFolder(directory.files,Object.keys(CORE_PERMISSIONS));
      if(pack.manifest.id!==pluginId)throw new Error('The development plugin ID changed. Load the directory again.');
      const old=this.service.get(pluginId)!;
      const signature=(p:PluginPackage)=>JSON.stringify([...p.manifest.permissions].sort((a,b)=>a.name.localeCompare(b.name)));
      const current=this.snapshot.sources[pluginId];
      if(signature(pack)!==signature(old.pack)){
        this.publish({...this.snapshot.sources,[pluginId]:{...current,error:'Permission declarations changed. Review before reloading.',pending:{pack,directory}}});return;
      }
      this.service.install(pack,old.grants);
      this.publish({...this.snapshot.sources,[pluginId]:{...current,directory,error:'',pending:undefined,debug:developmentScripts(directory,pluginId),updatedAt:Date.now()}});
    }catch(error){if(!this.disposed&&this.snapshot.sources[pluginId]?.directory.token===token){const current=this.snapshot.sources[pluginId];this.publish({...this.snapshot.sources,[pluginId]:{...current,error:String(error instanceof Error?error.message:error)}});}}
    finally{this.running.delete(pluginId);if(this.forceQueued.delete(pluginId))void this.refresh(pluginId,true);}
  }
  approve(pluginId:string,pack:PluginPackage,grant:PluginGrant){
    const current=this.snapshot.sources[pluginId],pending=current?.pending;
    if(!pending||JSON.stringify(pack)!==JSON.stringify(pending.pack))throw new Error('Development files changed during review. Open the review again.');
    this.service.install(pack,grant);this.attach(pluginId,pending.directory);
  }
  tick(){if(!this.snapshot.enabled)return;for(const [id,source]of Object.entries(this.snapshot.sources)){if(!this.service.get(id)){this.detach(id);continue;}if(source.watching&&this.service.get(id)?.enabled)void this.refresh(id);}}
  dispose(){this.disposed=true;for(const source of Object.values(this.snapshot.sources))void this.transport.forget(source.directory.token).catch(()=>undefined);this.snapshot={enabled:false,sources:{}};}
}
