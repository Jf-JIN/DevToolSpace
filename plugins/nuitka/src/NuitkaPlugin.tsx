import {localizeOption,usePluginText,PluginLanguage} from './localization';
import { Select } from '../../../plugin-tools/ui/Select';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevToolSpacePluginSDK, PluginContext, PluginProject } from '../../../plugin-tools/index';
import { exportNuitkaScript, formatNuitkaCommand, nuitkaPaths } from './command';
import { displayName, isNuitkaDraft, newNuitkaConfig, optionList, optionText, setOption, type BuildPlatform, type CommandShell, type OptionValue, type NuitkaConfig } from './model';
import { OPTIONS, OPTION_GROUPS, NUITKA_REFERENCE, type OptionDefinition, type OptionGroup } from './options';
import { errorMessage, Field, Modal, PathInput, Rows } from './controls';
import { ImportCommand } from './ImportCommand';
import { OptionValuesEditor } from './OptionValuesEditor';
import { CapabilityButton, PluginAccess } from './access';
import { TemplateManager } from './TemplateManager';
import { TEMPLATE_STORAGE_KEY, applyTemplate, emptyTemplateLibrary, initialTemplateConfig, mergeTemplateEdits, parseTemplateLibrary, type TemplateLibrary } from './templates';

type Props = { sdk: DevToolSpacePluginSDK };
type Page = 'configuration' | 'command';
const shellNames = { cmd: 'CMD', powershell: 'PowerShell 7', sh: 'Shell' };
const kindForShell = { cmd: 'Cmd', powershell: 'PowerShell7', sh: 'Sh' } as const;
const fileSuffix = { cmd: 'cmd', powershell: 'ps1', sh: 'sh' };
function preview(config: NuitkaConfig) {
  try { return { command: formatNuitkaCommand(config), error: '' }; }
  catch (reason) { return { command: '', error: errorMessage(reason) }; }
}
function configured(value: OptionValue | undefined) { return value !== undefined && value !== false && (!Array.isArray(value) || value.length > 0); }

function NuitkaPluginView({ sdk }: Props) {
  const tr=usePluginText();
  const localizedOptions=OPTIONS.map(def=>localizeOption(def,tr));

  const [config, setConfig] = useState(() => newNuitkaConfig(/Win/i.test(navigator.userAgent) ? 'windows' : 'linux'));
  const [context, setContext] = useState<PluginContext | null>(null), [projects, setProjects] = useState<PluginProject[]>([]);
  const [projectId, setProjectId] = useState(''), [flowId, setFlowId] = useState('');
  const [page, setPage] = useState<Page>('configuration'), [group, setGroup] = useState<OptionGroup>('output');
  const [search, setSearch] = useState(''), [configuredOnly, setConfiguredOnly] = useState(false);
  const [hydrated, setHydrated] = useState(false), [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState('');
  const [importing, setImporting] = useState(false), [pathsOpen, setPathsOpen] = useState(false), [newConfig, setNewConfig] = useState(false);
  const [editing, setEditing] = useState<OptionDefinition | null>(null);
  const [templateLibrary,setTemplateLibrary]=useState(emptyTemplateLibrary),[templatesReady,setTemplatesReady]=useState(false),[templatesOpen,setTemplatesOpen]=useState(false),[newTemplateId,setNewTemplateId]=useState('');
  const savingTemplates=useRef(false);
  const current = useRef(config); current.current = config;
  const active = useRef(true);
  const fail = useCallback((reason: unknown) => { if (active.current) { setError(errorMessage(reason)); setNotice(''); } }, []);
  const act = async (label: string, operation: () => Promise<void>) => {
    setBusy(label); setError(''); setNotice('');
    try { await operation(); } catch (reason) { fail(reason); } finally { if (active.current) setBusy(''); }
  };
  const update = (fn: (draft: NuitkaConfig) => void) => {
    setConfig(old => { const draft = structuredClone(old); fn(draft); return draft; }); setDirty(true); setNotice('');
  };
  const option = (key: string, value: OptionValue | undefined) => update(draft => {
    setOption(draft, key, value);
    if (key === 'help' && value) delete draft.options.version;
    if (key === 'version' && value) delete draft.options.help;
  });
  useEffect(() => {
    active.current = true;
    void (async () => {
      const ctx = await sdk.context.get(); if (!active.current) return; setContext(ctx);
      if (ctx.permissions.includes('storage')) {
        const stored = await sdk.storage.get('nuitka.config');if(active.current&&isNuitkaDraft(stored))setConfig(stored);
        const library = parseTemplateLibrary(await sdk.storage.get(TEMPLATE_STORAGE_KEY));
        if(active.current){setTemplateLibrary(library);setConfig(initialTemplateConfig(current.current.platform,library,stored));setTemplatesReady(true);}
      } else setTemplatesReady(true);
      if (ctx.permissions.includes('workspace.read')) {
        const list = await sdk.workspace.listProjects(); if (!active.current) return; setProjects(list);
        const selected = list.find(project => project.id === ctx.currentProjectId) ?? list[0];
        setProjectId(selected?.id ?? ''); setFlowId(selected?.flows.find(flow => flow.id === ctx.currentFlowId)?.id ?? selected?.flows[0]?.id ?? '');
      }
    })().catch(fail).finally(() => { if (active.current) setHydrated(true); });
    return () => { active.current = false; };
  }, [sdk, fail]);
  useEffect(() => {
    if (!hydrated || !dirty || !context?.permissions.includes('storage')) return;
    const timer = setTimeout(() => { void sdk.storage.set('nuitka.config', config).then(() => { if (active.current && current.current === config) setDirty(false); }, fail); }, 450);
    return () => clearTimeout(timer);
  }, [config, dirty, context, hydrated, sdk, fail]);
  const generated=preview(config),selectedCount=Object.values(config.options).filter(configured).length;
  const exportScript=()=>void act('export',async()=>{const path=await sdk.ui.saveText(exportNuitkaScript(config),`${displayName(config).replace(/[\\/:*?"<>|]/g,'_')}.${fileSuffix[config.shell]}`);if(path)setNotice(tr("脚本已导出"));});
  const openMode=(mode:NuitkaConfig['mode'])=>{if(config.mode!==mode)update(d=>{d.mode=mode;});setPage('configuration');};
  async function saveTemplates(next:TemplateLibrary){if(savingTemplates.current)throw Error(tr("模板正在保存, 请稍后重试."));savingTemplates.current=true;try{const fresh=parseTemplateLibrary(await sdk.storage.get(TEMPLATE_STORAGE_KEY)),merged=mergeTemplateEdits(templateLibrary,parseTemplateLibrary(next),fresh);await sdk.storage.set(TEMPLATE_STORAGE_KEY,merged);if(active.current)setTemplateLibrary(merged);return merged;}finally{savingTemplates.current=false;}}
  async function refreshTemplates(){const library=parseTemplateLibrary(await sdk.storage.get(TEMPLATE_STORAGE_KEY));if(active.current)setTemplateLibrary(library);}
  const renderOption=(def:OptionDefinition)=>{const value=config.options[def.key];let control;
   if(def.kind==='flag')control=<label className="pi-checkbox" title={tr('--'+def.key+' · '+def.hint)}><input type="checkbox" aria-label={tr(def.label)} checked={value===true} onChange={e=>option(def.key,e.target.checked)}/>{tr(def.label)}</label>;
   else if(def.kind==='list')control=<Field label={tr(def.label)} hint={tr('--'+def.key+' · '+def.hint)}><button type="button" className="pi-values-summary" aria-label={tr("编辑{0}", [tr(def.label)])} onClick={()=>setEditing(def)}><b>{tr("编辑列表 [{0}]", [optionList(config,def.key).length])}</b><span>{optionList(config,def.key).join(' · ')}</span></button></Field>;
   else if(def.kind==='choice')control=<Field label={tr(def.label)} hint={tr('--'+def.key+' · '+def.hint)}><Select aria-label={tr(def.label)} value={optionText(config,def.key)} onChange={e=>option(def.key,e.target.value||undefined)}><option value="">{tr("默认")}</option>{def.choices?.map(choice=><option key={choice}>{choice}</option>)}</Select></Field>;
   else control=<Field label={tr(def.label)} hint={tr('--'+def.key+' · '+def.hint)}>{def.path&&(!def.output||def.path==='directory')?<PathInput sdk={sdk} onError={fail} label={tr(def.label)} kind={def.path} value={optionText(config,def.key)} onChange={s=>option(def.key,s||undefined)}/>:<input aria-label={tr(def.label)} type={def.key==='macos-sign-keyring-password'?'password':'text'} value={optionText(config,def.key)} onChange={e=>option(def.key,e.target.value||undefined)} spellCheck={false}/>}</Field>;
   return <div key={def.key} className="pi-option" data-option={def.key}>{control}{value!==undefined&&<button type="button" className="pi-option-reset" aria-label={tr("重置 --{0}", [def.key])} title={tr("清除此参数")} onClick={()=>option(def.key,undefined)}>↺</button>}</div>;
  };
  const inputFields=<div className="pi-input-fields"><Field label={tr("入口脚本 / 包目录")} hint={tr("位置入口只接受一个文件; 编译包可选择目录. 多入口请在精细配置中使用 --main.")}><PathInput sdk={sdk} onError={fail} label={tr("入口文件")} kind={config.options.mode==='package'?'directory':'file'} value={config.inputs[0]??''} onChange={s=>update(d=>{d.inputs=s?[s]:[];})}/></Field><Field label={tr("工作目录")} hint={tr("相对路径与项目配置以此目录为基准.")}><PathInput sdk={sdk} onError={fail} label={tr("工作目录")} kind="directory" value={config.cwd} onChange={s=>update(d=>{d.cwd=s;})}/></Field></div>;
  const quick=['mode','output-filename','output-dir',config.platform==='windows'?'windows-console-mode':config.platform==='macos'?'macos-app-console-mode':'linux-app-console-mode',config.platform==='windows'?'windows-icon-from-ico':config.platform==='macos'?'macos-app-icon':'linux-app-icon','remove-output','assume-yes-for-downloads'];
  const fine=localizedOptions.filter(d=>(!configuredOnly||configured(config.options[d.key]))&&(search?`${d.key} ${d.label} ${d.hint}`.toLowerCase().includes(search.toLowerCase()):d.group===group));
  const platform=<Select aria-label={tr("构建平台")} title={tr("用于界面和脚本格式选择; 实际目标还取决于 Python、C 编译器和 Nuitka 的 target 参数.")} value={config.platform} onChange={e=>update(d=>{d.platform=e.target.value as BuildPlatform;})}><option value="windows">Windows</option><option value="linux">Linux</option><option value="macos">macOS</option></Select>;
  return <PluginAccess permissions={context?.permissions??[]}><div className="nuitka-app">
   <header className="pi-toolbar"><nav className="pi-segment" aria-label={tr("Nuitka 页面")}><button type="button" className={page==='configuration'&&config.mode==='quick'?'selected':''} onClick={()=>openMode('quick')}>{tr("快速配置")}</button><button type="button" className={page==='configuration'&&config.mode==='fine'?'selected':''} onClick={()=>openMode('fine')}>{tr("精细配置")}</button><button type="button" className={page==='command'?'selected':''} onClick={()=>setPage('command')}>{tr("命令")}</button></nav><div className="pi-toolbar-tools"><span className="pi-muted pi-reference" title={tr("{0} · {1} 个参数", [NUITKA_REFERENCE, localizedOptions.length])}>CLI [{localizedOptions.length}]</span><button type="button" disabled={!hydrated} onClick={()=>setImporting(true)}>{tr("↓ 导入命令")}</button><CapabilityButton permission="ui.dialogs" type="button" disabled={!!generated.error||!!busy} title={generated.error||tr("导出含工作目录和退出状态的脚本")} onClick={exportScript}>{tr("↑ 导出脚本")}</CapabilityButton><CapabilityButton permission="storage" type="button" disabled={!hydrated||!templatesReady||!!busy} onClick={()=>setTemplatesOpen(true)}>{tr("参数模板")}</CapabilityButton><button type="button" aria-label={tr("Nuitka 插件权限")} title={tr("插件权限设置")} disabled={!hydrated||!!busy} onClick={()=>void act('permissions',()=>sdk.ui.openSettings())}>⚙</button><button type="button" aria-label={tr("新建构建配置")} title={tr("新建构建配置")} disabled={!hydrated||!!busy} onClick={()=>{setNewTemplateId(templateLibrary.defaultId??'');setNewConfig(true);}}>＋</button></div></header>
   {error&&<div className="pi-alert error" role="alert"><span>{tr(error)}</span><button type="button" aria-label={tr("关闭提示")} onClick={()=>setError('')}>×</button></div>}{notice&&<div className="pi-alert success" role="status">{tr(notice)}</div>}
   <div className="pi-python"><Field label="Python" hint={tr("选择用于生成 Nuitka 命令的 Python; 不会检测安装或启动进程.")}><PathInput sdk={sdk} onError={fail} label={tr("Python 可执行文件")} value={config.python} placeholder={config.platform==='windows'?tr("选择 python.exe"):tr("选择 python3")} onChange={s=>update(d=>{d.python=s;d.launcher={kind:'python',executable:s,args:[]};})}/></Field></div>
   <main className="pi-main"><section className="pi-configuration" hidden={page!=='configuration'} aria-label={tr("构建配置")}>
    <div className="pi-fine-toolbar">{config.mode==='fine'&&<input aria-label={tr("搜索 Nuitka 参数")} placeholder={tr("搜索参数")} value={search} onChange={e=>setSearch(e.target.value)}/>}<button type="button" className={configuredOnly?'selected':''} aria-pressed={configuredOnly} title={tr("只显示当前已配置参数")} onClick={()=>{if(config.mode==='quick')openMode('fine');setConfiguredOnly(x=>!x);}}>{tr("已配置 [{0}]", [selectedCount])}</button>{platform}</div>
    {config.mode==='quick'?<>{inputFields}<div className="pi-quick-options">{quick.map(key=>localizedOptions.find(d=>d.key===key)!).map(renderOption)}</div><div className="pi-quick-links">{['include-data-files','include-data-dir','include-package','include-module','enable-plugins'].map(key=>{const def=localizedOptions.find(d=>d.key===key)!;return <button type="button" key={key} onClick={()=>setEditing(def)}>{tr(def.label)} [{optionList(config,key).length}]</button>;})}<button type="button" onClick={()=>openMode('fine')}>{tr("全部参数 [{0}]", [localizedOptions.length])}</button></div></>:<>
     {!search&&<div className="pi-option-tabs" role="tablist" aria-label={tr("参数分类")}>{Object.entries(OPTION_GROUPS).map(([key,title])=><button type="button" key={key} role="tab" aria-selected={group===key} className={group===key?'selected':''} onClick={()=>setGroup(key as OptionGroup)}>{tr(title)}</button>)}</div>}
     {!search&&group==='output'&&inputFields}<div className="pi-all-options">{fine.map(renderOption)}{!fine.length&&<span className="pi-muted">{tr("没有匹配的参数")}</span>}</div>
     {!search&&group==='runtime'&&<Field label={tr("程序运行参数")} hint={tr("启用 --run 后, 在位置入口后原样传给编译得到的程序; 一项一个参数.")}><Rows sdk={sdk} onError={fail} label={tr("运行参数")} values={config.runArgs} onChange={values=>update(d=>{d.runArgs=values;})}/></Field>}
    </>}
   </section><section className="pi-command-page" hidden={page!=='command'} aria-label={tr("命令配置")}>
    <div className="pi-preview-heading"><Field label={tr("命令格式")}><Select aria-label={tr("导出命令格式")} value={config.shell} onChange={e=>update(d=>{d.shell=e.target.value as CommandShell;})}>{Object.entries(shellNames).map(([value,label])=><option key={value} value={value}>{tr(label)}</option>)}</Select></Field><span className="pi-spacer"/><button type="button" onClick={()=>setPathsOpen(true)}>{tr("引用路径")}</button></div>
    <pre className="pi-code pi-command" aria-label={tr("Nuitka 命令")}>{generated.command||<span className="pi-muted">{tr(generated.error)}</span>}</pre>
    <details className="pi-parameter-review"><summary>{tr("已配置参数 [{0}]", [selectedCount])}</summary><table><tbody>{localizedOptions.filter(d=>configured(config.options[d.key])).map(d=><tr key={d.key}><td title={tr(d.hint)}>--{d.key}</td><td className="pi-selectable">{Array.isArray(config.options[d.key])?(config.options[d.key] as string[]).join('\n'):String(config.options[d.key])}</td><td><button type="button" title={tr("清除此参数")} aria-label={tr("移除参数 --{0}", [d.key])} onClick={()=>option(d.key,undefined)}>↺</button></td></tr>)}</tbody></table></details>
    <div className="pi-project-target"><div className="pi-grid"><Field label={tr("项目")}><Select aria-label={tr("添加步骤的项目")} value={projectId} onChange={e=>{const selected=projects.find(p=>p.id===e.target.value);setProjectId(selected?.id??'');setFlowId(selected?.flows[0]?.id??'');}}><option value="">{tr("选择项目")}</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field><Field label={tr("流程")}><Select aria-label={tr("添加步骤的流程")} value={flowId} onChange={e=>setFlowId(e.target.value)}><option value="">{tr("选择流程")}</option>{projects.find(p=>p.id===projectId)?.flows.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</Select></Field></div><CapabilityButton permission="workspace.write" type="button" disabled={!!generated.error||!projectId||!flowId||!!busy} title={generated.error||tr("追加为未保存的本地命令步骤")} onClick={()=>void act('append',async()=>{await sdk.workspace.appendCommand({projectId,flowId,name:tr("Nuitka 构建 {0}", [displayName(config)]).slice(0,64),command:generated.command,cwd:config.cwd,kind:kindForShell[config.shell]});setNotice(tr("已添加为流程步骤"));})}>{tr("添加为流程步骤")}</CapabilityButton></div>
   </section></main>
   <footer className="pi-command-footer"><button type="button" className="pi-footer-status" title={dirty&&!context?.permissions.includes('storage')?tr("未授权插件存储, 关闭后不保留配置"):tr("查看命令预览")} onClick={()=>setPage('command')}>{tr("命令预览")}</button><span className="pi-spacer"/><CapabilityButton permission="ui.clipboard" type="button" className="primary" disabled={!!generated.error||!!busy} title={generated.error||tr("复制完整命令")} onClick={()=>void act('copy',async()=>{await sdk.ui.copyText(generated.command);setNotice(tr("命令已复制"));})}>{tr("复制命令")}</CapabilityButton></footer>
   {editing&&<OptionValuesEditor sdk={sdk} definition={editing} values={optionList(config,editing.key)} platform={config.platform} onClose={()=>setEditing(null)} onSave={values=>{option(editing.key,values.length?values:undefined);setEditing(null);}}/>}
   {importing&&<ImportCommand sdk={sdk} platform={config.platform} cwd={config.cwd} projects={projects} projectId={projectId} onClose={()=>setImporting(false)} onImport={value=>{setConfig(value);setDirty(true);setError('');setNotice(tr("命令已导入"));setImporting(false);setPage('configuration');setGroup('output');setSearch('');setConfiguredOnly(false);}}/>}
   {templatesOpen&&<TemplateManager sdk={sdk} config={config} library={templateLibrary} onSave={saveTemplates} onRefresh={refreshTemplates} onClose={()=>setTemplatesOpen(false)} onLoad={template=>{setConfig(applyTemplate(config,template));setDirty(true);setNotice(tr("已载入模板: {0}", [template.name]));setTemplatesOpen(false);}}/>}
   {newConfig&&<Modal title={tr("新建构建配置")} onClose={()=>setNewConfig(false)} footer={<><button type="button" onClick={()=>setNewConfig(false)}>{tr("取消")}</button><button type="button" className="primary" onClick={()=>{let next=newNuitkaConfig(config.platform);next.python=config.python;next.launcher={kind:'python',executable:config.python,args:[]};const template=templateLibrary.templates.find(t=>t.id===newTemplateId);if(template)next=applyTemplate(next,template);setConfig(next);setDirty(true);setError('');setNewConfig(false);setPage('configuration');setSearch('');setConfiguredOnly(false);}}>{tr("新建")}</button></>}><Field label={tr("使用模板")} hint={tr("空白配置保留当前 Python; 模板只设置选中的字段.")}><Select aria-label={tr("新建配置使用模板")} value={newTemplateId} onChange={e=>setNewTemplateId(e.target.value)}><option value="">{tr("空白配置(保留 Python)")}</option>{templateLibrary.templates.map(t=><option key={t.id} value={t.id}>{t.name}{t.id===templateLibrary.defaultId?tr("· 默认"):''}</option>)}</Select></Field></Modal>}
   {pathsOpen&&<Modal title={tr("引用路径")} wide onClose={()=>setPathsOpen(false)} footer={<button type="button" onClick={()=>setPathsOpen(false)}>{tr("关闭")}</button>}><table><tbody>{nuitkaPaths(config).map((ref,i)=><tr key={i}><td>{tr(ref.label)}</td><td className="pi-selectable">{ref.path}</td><td title={tr("插件不读取本地文件, 不对存在性作成功判断.")}>{ref.output?tr("输出项"):ref.pattern?tr("模式 / 占位符"):tr("未检查")}</td></tr>)}</tbody></table></Modal>}
  </div></PluginAccess>;
}

export function NuitkaPlugin({sdk}:Props){return <PluginLanguage sdk={sdk}><NuitkaPluginView sdk={sdk}/></PluginLanguage>;}
