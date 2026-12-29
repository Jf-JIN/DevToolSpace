import type {DevToolSpacePluginSDK} from '../../../plugin-tools/index';
import {uuid} from './encoding.ts';
export type KeyTemplate={id:string;name:string;kind:'hmac'|'aes';algorithm:string;encoding:string;updatedAt:string};
type Index={version:1;items:KeyTemplate[];last:Partial<Record<'hmac'|'aes',string>>};
const empty=():Index=>({version:1,items:[],last:{}});
export class KeyTemplates {
  private sdk:DevToolSpacePluginSDK;
  constructor(sdk:DevToolSpacePluginSDK){this.sdk=sdk;}
  async list():Promise<Index> {const raw=await this.sdk.storage.get('key-templates.v1') as Index|null;if(!raw)return empty();if(raw.version!==1||!Array.isArray(raw.items)||raw.items.some(t=>!t||!/^[a-f0-9]{32}$/.test(t.id)||!['hmac','aes'].includes(t.kind)||typeof t.name!=='string')||raw.items.length>100)throw new Error('密钥模板索引无效');return {version:1,items:raw.items,last:raw.last??{}};}
  private secure(){if(!this.sdk.secrets)throw new Error('当前宿主不支持系统安全存储，请更新桌面版');return this.sdk.secrets;}
  async save(template:Omit<KeyTemplate,'id'|'updatedAt'>,secret:string,id?:string) {
    if(!template.name.trim()||template.name.length>80||!secret)throw new Error('请填写模板名称和密钥');
    const index=await this.list();if(id&&!index.items.some(t=>t.id===id&&t.kind===template.kind))throw new Error('模板已不存在');
    const record:KeyTemplate={...template,name:template.name.trim(),id:id??uuid(false),updatedAt:new Date().toISOString()};
    await this.secure().set(record.id,secret);
    const next={...index,items:[...index.items.filter(t=>t.id!==record.id),record],last:{...index.last,[record.kind]:record.id}};
    try {await this.sdk.storage.set('key-templates.v1',next);}catch(error){if(!id)await this.secure().remove(record.id).catch(()=>{});throw error;}return record;
  }
  async restore(id:string){const index=await this.list(),record=index.items.find(t=>t.id===id);if(!record)throw new Error('模板不存在');const secret=await this.secure().get(id);if(secret===null)throw new Error('系统安全存储中没有此模板的密钥');await this.sdk.storage.set('key-templates.v1',{...index,last:{...index.last,[record.kind]:id}});return {record,secret};}
  async remove(id:string){const index=await this.list();if(!index.items.some(t=>t.id===id))return;await this.secure().remove(id);const last={...index.last};for(const kind of ['aes','hmac'] as const)if(last[kind]===id)delete last[kind];await this.sdk.storage.set('key-templates.v1',{...index,last,items:index.items.filter(t=>t.id!==id)});}
  async rename(id:string,name:string){if(!name.trim()||name.length>80)throw new Error('模板名称应为 1–80 个字符');const index=await this.list();await this.sdk.storage.set('key-templates.v1',{...index,items:index.items.map(t=>t.id===id?{...t,name:name.trim(),updatedAt:new Date().toISOString()}:t)});}
}
