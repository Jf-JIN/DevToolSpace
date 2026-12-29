import {localizeOption,usePluginText,PluginLanguage} from './localization';
import { Select } from '../../../plugin-tools/ui/Select';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DevToolSpacePluginSDK, PluginContext, PluginProject } from '../../../plugin-tools/index';
import { exportPyInstallerScript, formatPyInstallerCommand } from './command';
import { displayName, isPyInstallerDraft, isSpec, newPyInstallerConfig, optionList, optionText, setOption, type BuildPlatform, type CommandShell, type OptionValue, type PyInstallerConfig } from './model';
import { OPTIONS, OPTION_GROUPS, PYINSTALLER_REFERENCE_VERSION, type OptionDefinition, type OptionGroup } from './options';
import { errorMessage, Field, Modal, PathInput, Rows } from './controls';
import { ImportCommand } from './ImportCommand';
import { OptionValuesEditor } from './OptionValuesEditor';
import { VersionEditor } from './VersionEditor';
import { CapabilityButton, PluginAccess } from './access';
import { TemplateManager } from './TemplateManager';
import { TEMPLATE_STORAGE_KEY, applyTemplate, emptyTemplateLibrary, initialTemplateConfig, mergeTemplateEdits, parseTemplateLibrary, type TemplateLibrary } from './templates';

type Props = { sdk: DevToolSpacePluginSDK };
type Page = 'configuration' | 'command';
const shellNames = { cmd: 'CMD', powershell: 'PowerShell 7', sh: 'Shell' };
const kindForShell = { cmd: 'Cmd', powershell: 'PowerShell7', sh: 'Sh' } as const;
const fileSuffix = { cmd: 'cmd', powershell: 'ps1', sh: 'sh' };
const quickKeys = new Set(['onedir', 'onefile', 'console', 'windowed', 'name', 'icon', 'version-file', 'distpath', 'clean', 'noconfirm']);
const choiceLabels: Record<string, Record<string, string>> = {
  'splash-center': { primary: '主显示器', default: '窗口系统默认', virtual: '虚拟桌面中心', active: '活动显示器' },
  debug: { all: '全部', imports: '模块导入', bootloader: 'Bootloader', noarchive: '不创建 PYZ 归档' },
  optimize: { '-1': '继承解释器', '0': '0 · 不优化', '1': '1 · 移除 assert', '2': '2 · 同时移除文档字符串' },
  'hide-console': { 'hide-early': '启动时隐藏', 'hide-late': '启动后隐藏', 'minimize-early': '启动时最小化', 'minimize-late': '启动后最小化' },
};
function preview(config: PyInstallerConfig) {
  try { return { command: formatPyInstallerCommand(config), error: '' }; }
  catch (reason) { return { command: '', error: errorMessage(reason) }; }
}
function configured(value: OptionValue | undefined) { return value !== undefined && value !== false && (!Array.isArray(value) || value.length > 0); }

function PyInstallerPluginView({ sdk }: Props) {
  const tr=usePluginText();
  const localizedOptions=OPTIONS.map(def=>localizeOption(def,tr));

  const [config, setConfig] = useState(() => newPyInstallerConfig(/Win/i.test(navigator.userAgent) ? 'windows' : 'linux'));
  const [context, setContext] = useState<PluginContext | null>(null), [projects, setProjects] = useState<PluginProject[]>([]);
  const [projectId, setProjectId] = useState(''), [flowId, setFlowId] = useState('');
  const [page, setPage] = useState<Page>('configuration'), [group, setGroup] = useState<OptionGroup>('output');
  const [search, setSearch] = useState(''), [configuredOnly, setConfiguredOnly] = useState(false);
  const [hydrated, setHydrated] = useState(false), [dirty, setDirty] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState('');
  const [importing, setImporting] = useState(false), [versionEditing, setVersionEditing] = useState(false), [newConfig, setNewConfig] = useState(false);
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
  const update = (fn: (draft: PyInstallerConfig) => void) => {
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
        const stored = await sdk.storage.get('pyinstaller.config');if(active.current&&isPyInstallerDraft(stored))setConfig(stored);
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
    const timer = setTimeout(() => { void sdk.storage.set('pyinstaller.config', config).then(() => { if (active.current && current.current === config) setDirty(false); }, fail); }, 450);
    return () => clearTimeout(timer);
  }, [config, dirty, context, hydrated, sdk, fail]);
  const generated = preview(config), spec = isSpec(config);
  const cannotChange = tr("此选项由 SPEC 文件定义; 改用脚本入口后可编辑. 可用右侧重置按钮清除原有值.");
  const selectedCount = Object.values(config.options).filter(configured).length;
  const exportScript = () => void act('export', async () => {
    const path = await sdk.ui.saveText(exportPyInstallerScript(config), `${displayName(config).replace(/[\\/:*?"<>|]/g, '_') || 'build'}.${fileSuffix[config.shell]}`);
    if (path && active.current) setNotice(tr("已导出 {0}", [path]));
  });
  const openMode = (mode: PyInstallerConfig['mode']) => { if (config.mode !== mode) update(draft => { draft.mode = mode; }); setPage('configuration'); };
  async function saveTemplates(next:TemplateLibrary){
    if(savingTemplates.current)throw new Error(tr("模板正在保存, 请稍后重试."));savingTemplates.current=true;
    try{const fresh=parseTemplateLibrary(await sdk.storage.get(TEMPLATE_STORAGE_KEY)),merged=mergeTemplateEdits(templateLibrary,parseTemplateLibrary(next),fresh);await sdk.storage.set(TEMPLATE_STORAGE_KEY,merged);if(active.current)setTemplateLibrary(merged);return merged;}
    finally{savingTemplates.current=false;}
  }
  async function refreshTemplates(){const library=parseTemplateLibrary(await sdk.storage.get(TEMPLATE_STORAGE_KEY));if(active.current)setTemplateLibrary(library);}
  const renderOption = (definition: OptionDefinition) => {
    const key = definition.key, value = config.options[key], disabled = spec && !definition.spec && !definition.defaultSpec;
    const hint = `--${key}${definition.aliases?.length ? ' / ' + definition.aliases.join(' / ') : ''} · ${definition.hint}${definition.platform ? ' · ' + definition.platform : ''}`;
    const radio = ['onedir', 'onefile', 'console', 'windowed'].includes(key);
    const checked = radio ? key === 'onedir' ? !config.options.onefile : key === 'console' ? !config.options.windowed : value === true : value === true;
    let control;
    if (definition.kind === 'flag') control = <label className="pi-checkbox" title={disabled ? cannotChange : hint}><input type={radio ? 'radio' : 'checkbox'} name={radio ? ['onedir', 'onefile'].includes(key) ? 'bundle-mode' : 'console-mode' : undefined} aria-label={tr(definition.label)} checked={checked} disabled={disabled} onChange={event => option(key, event.target.checked)} />{tr(definition.label)}</label>;
    else if (definition.kind === 'choice') control = <Select aria-label={tr(definition.label)} value={optionText(config, key)} disabled={disabled} onChange={event => option(key, event.target.value || undefined)}><option value="">{tr("默认")}</option>{optionText(config, key) && !definition.choices?.includes(optionText(config, key)) && <option value={optionText(config, key)} disabled>{tr("{0}(待补全)", [optionText(config, key)])}</option>}{definition.choices?.map(choice => <option value={choice} key={choice}>{tr(choiceLabels[key]?.[choice] || choice)}</option>)}</Select>;
    else if (definition.kind === 'repeat-choice') control = <div className="pi-choice-list">{definition.choices?.map(choice => <label className="pi-checkbox" key={choice} title={choice}><input type="checkbox" aria-label={`${definition.label} ${choice}`} checked={optionList(config, key).includes(choice)} disabled={disabled} onChange={event => option(key, event.target.checked ? [...optionList(config, key), choice] : optionList(config, key).filter(item => item !== choice))} />{tr(choiceLabels[key]?.[choice] || choice)}</label>)}</div>;
    else if (definition.kind === 'mapping' || definition.kind === 'list') control = <button type="button" className="pi-values-summary" aria-label={tr("编辑{0}", [tr(definition.label)])} title={disabled ? cannotChange : optionList(config, key).join('\n') || hint} disabled={disabled} onClick={() => setEditing(definition)}><span>{optionList(config, key).join(' · ') || tr("未设置")}</span><b>{tr("编辑 [{0}]", [optionList(config, key).length])}</b></button>;
    else if (key === 'manifest') control = <div className="pi-path pi-manifest"><textarea aria-label={tr(definition.label)} rows={2} value={optionText(config, key)} disabled={disabled} onChange={event => option(key, event.target.value || undefined)} spellCheck={false} /><CapabilityButton permission="ui.dialogs" type="button" disabled={disabled} aria-label={tr("选择清单文件")} title={tr("选择 Manifest 文件")} onClick={() => { void sdk.ui.pickPath('file').then(path => { if (path) option(key, path); }).catch(fail); }}>…</CapabilityButton></div>;
    else if (definition.path) control = <div className="pi-inline-control"><PathInput label={tr(definition.label)} value={optionText(config, key)} onChange={next => option(key, next || undefined)} kind={definition.path} sdk={sdk} onError={fail} disabled={disabled} reason={cannotChange} />{key === 'version-file' && <button type="button" title={disabled ? cannotChange : tr("创建、编辑或预览 Windows 版本资源文件")} disabled={disabled} onClick={() => setVersionEditing(true)}>{tr("编辑版本")}</button>}</div>;
    else control = <input aria-label={tr(definition.label)} value={optionText(config, key)} onChange={event => option(key, event.target.value || undefined)} disabled={disabled} spellCheck={false} />;
    return <div className={`pi-option ${definition.kind === 'flag' ? 'flag' : ''}`} key={key} data-option={key} title={disabled ? cannotChange : undefined}>
      {definition.kind === 'flag' ? control : <Field label={tr(definition.label)} hint={tr(hint)}>{control}</Field>}
      {configured(value) && <button className="pi-option-reset" type="button" title={tr("清除 --{0}", [key])} aria-label={tr("清除 --{0}", [key])} onClick={() => option(key, undefined)}>↺</button>}
    </div>;
  };
  const inputFields = <div className="pi-input-fields">
    <Field label={tr("入口脚本 / SPEC")} hint={tr("一个文件一项; 多个脚本归入同一应用, 以第一项作为入口. SPEC 文件中的 Python 代码不会在导入时执行.")}><Rows values={config.inputs} onChange={values => update(draft => { draft.inputs = values; })} label={tr("入口文件")} sdk={sdk} onError={fail} kind="file" /></Field>
    <Field label={tr("工作目录")} hint={tr("相对路径以此目录为基准.")}><PathInput label={tr("工作目录")} value={config.cwd} onChange={value => { update(draft => { draft.cwd = value; }); }} kind="directory" sdk={sdk} onError={fail} /></Field>
  </div>;
  const fineOptions = localizedOptions.filter(definition => (!configuredOnly || configured(config.options[definition.key])) && (search ? `${definition.key} ${definition.label} ${(definition.aliases ?? []).join(' ')}`.toLowerCase().includes(search.toLowerCase()) : definition.group === group));
  return <PluginAccess permissions={context?.permissions ?? []}><div className="pyinstaller-app">
    <header className="pi-toolbar">
      <nav className="pi-segment" aria-label={tr("PyInstaller 页面")}><button type="button" className={page === 'configuration' && config.mode === 'quick' ? 'selected' : ''} onClick={() => openMode('quick')}>{tr("快速配置")}</button><button type="button" className={page === 'configuration' && config.mode === 'fine' ? 'selected' : ''} onClick={() => openMode('fine')}>{tr("精细配置")}</button><button type="button" className={page === 'command' ? 'selected' : ''} onClick={() => setPage('command')}>{tr("命令")}</button></nav>
      <div className="pi-toolbar-tools"><span className="pi-muted pi-reference" title={tr("覆盖 PyInstaller {0} 的 {1} 个公开 CLI 参数.", [PYINSTALLER_REFERENCE_VERSION, localizedOptions.length])}>CLI {PYINSTALLER_REFERENCE_VERSION}</span><button type="button" onClick={() => setImporting(true)} disabled={!hydrated}>{tr("↓ 导入命令")}</button><CapabilityButton permission="ui.dialogs" type="button" onClick={exportScript} disabled={Boolean(generated.error || busy)} title={generated.error || tr("导出含工作目录的可执行脚本")}>{tr("↑ 导出脚本")}</CapabilityButton><CapabilityButton permission="storage" type="button" disabled={!hydrated || !templatesReady || Boolean(busy)} title={tr("保存、载入和管理可重复使用的默认参数")} onClick={()=>setTemplatesOpen(true)}>{tr("参数模板")}</CapabilityButton><button type="button" aria-label={tr("PyInstaller 插件权限")} title={tr("插件权限设置")} disabled={!hydrated || Boolean(busy)} onClick={() => void act('permissions', () => sdk.ui.openSettings())}>⚙</button><button type="button" aria-label={tr("新建构建配置")} title={tr("新建构建配置")} disabled={!hydrated || Boolean(busy)} onClick={() => {setNewTemplateId(templateLibrary.defaultId??'');setNewConfig(true);}}>＋</button></div>
    </header>
    {error && <div className="pi-alert error" role="alert"><span>{tr(error)}</span><button type="button" title={tr("关闭提示")} onClick={() => setError('')}>×</button></div>}{notice && <div className="pi-alert success" role="status">{tr(notice)}</div>}
    <div className="pi-python"><Field label="Python" hint={tr("用于生成命令的 Python 路径.")}><PathInput value={config.python} label={tr("Python 可执行文件")} sdk={sdk} onError={fail} placeholder={config.platform === 'windows' ? tr("选择 python.exe") : tr("选择 python3")} onChange={value => update(draft => { draft.python = value; draft.launcher = { kind: 'python', executable: value, args: [] }; })} /></Field></div>
    <main className="pi-main">
      <section className="pi-configuration" hidden={page !== 'configuration'} aria-label={tr("构建配置")}>
        {config.mode === 'quick' ? <>
          {inputFields}
          <div className="pi-grid"><Field label={tr("打包方式")}><Select aria-label={tr("打包方式")} disabled={spec} title={spec ? cannotChange : '--onedir / --onefile'} value={config.options.onefile ? 'onefile' : 'onedir'} onChange={event => option(event.target.value, true)}><option value="onedir">{tr("目录")}</option><option value="onefile">{tr("单文件")}</option></Select></Field><Field label={tr("控制台")}><Select aria-label={tr("控制台")} disabled={spec} title={spec ? cannotChange : tr("--console / --windowed · Windows / macOS 生效")} value={config.options.windowed ? 'windowed' : 'console'} onChange={event => option(event.target.value, true)}><option value="console">{tr("显示")}</option><option value="windowed">{tr("隐藏")}</option></Select></Field></div>
          <div className="pi-quick-options">{localizedOptions.filter(definition => ['name', 'icon', 'version-file', 'distpath', 'clean', 'noconfirm'].includes(definition.key)).map(renderOption)}</div>
          <div className="pi-quick-links"><button type="button" disabled={spec} title={spec ? cannotChange : '--add-data'} onClick={() => setEditing(localizedOptions.find(item => item.key === 'add-data')!)}>{tr("附加资源 [{0}]", [optionList(config, 'add-data').length])}</button><button type="button" disabled={spec} title={spec ? cannotChange : '--hidden-import'} onClick={() => setEditing(localizedOptions.find(item => item.key === 'hidden-import')!)}>{tr("隐藏导入 [{0}]", [optionList(config, 'hidden-import').length])}</button>{Object.keys(config.options).some(key => !quickKeys.has(key)) && <button type="button" onClick={() => openMode('fine')}>{tr("更多参数 [{0}]", [Object.keys(config.options).filter(key => !quickKeys.has(key)).length])}</button>}</div>
        </> : <>
          <div className="pi-fine-toolbar"><input aria-label={tr("搜索 PyInstaller 参数")} value={search} onChange={event => setSearch(event.target.value)} placeholder={tr("搜索参数")} /><button type="button" className={configuredOnly ? 'selected' : ''} aria-pressed={configuredOnly} title={tr("只显示当前已配置的参数")} onClick={() => setConfiguredOnly(old => !old)}>{tr("已配置 [{0}]", [selectedCount])}</button><Select aria-label={tr("构建平台")} value={config.platform} title={tr("所选 Python 的运行平台; PyInstaller 不提供跨平台构建.")} onChange={event => update(draft => { draft.platform = event.target.value as BuildPlatform; })}><option value="windows">Windows</option><option value="linux">Linux</option><option value="macos">macOS</option></Select></div>
          {!search && <div className="pi-option-tabs" role="tablist" aria-label={tr("参数分类")}>{Object.entries(OPTION_GROUPS).map(([key, label]) => { const count = localizedOptions.filter(definition => definition.group === key && configured(config.options[definition.key])).length; return <button type="button" role="tab" aria-selected={group === key} className={group === key ? 'selected' : ''} key={key} onClick={() => setGroup(key as OptionGroup)}>{tr(label)}{count > 0 && <small>{count}</small>}</button>; })}</div>}
          {!search && group === 'output' && inputFields}
          <div className="pi-all-options">{fineOptions.map(renderOption)}{!fineOptions.length && <span className="pi-muted">{tr("没有匹配的参数")}</span>}</div>
          {!search && group === 'runtime' && <Field label={tr("SPEC 自定义参数")} hint={tr("在 -- 后传给 SPEC, 每项一个参数; 空字符串也是有效参数.")}><Rows values={config.specArgs} onChange={values => update(draft => { draft.specArgs = values; })} label={tr("SPEC 参数")} sdk={sdk} onError={fail} /></Field>}
        </>}
      </section>
      <section className="pi-command-page" hidden={page !== 'command'} aria-label={tr("命令配置")}>
        <div className="pi-preview-heading"><Field label={tr("命令格式")}><Select aria-label={tr("导出命令格式")} value={config.shell} onChange={event => update(draft => { draft.shell = event.target.value as CommandShell; })}>{Object.entries(shellNames).map(([value, name]) => <option value={value} key={value}>{name}</option>)}</Select></Field><span className="pi-spacer" /><CapabilityButton permission="ui.clipboard" type="button" disabled={Boolean(generated.error || busy)} title={generated.error || tr("复制完整命令")} onClick={() => void act('copy', async () => { await sdk.ui.copyText(generated.command); setNotice(tr("命令已复制")); })}>{tr("复制")}</CapabilityButton></div>
        <pre className="pi-code pi-command" aria-label={tr("PyInstaller 命令")}>{generated.command || <span className="pi-muted">{tr(generated.error)}</span>}</pre>
        <details className="pi-parameter-review"><summary>{tr("已配置参数 [{0}]", [selectedCount])}</summary><table><tbody>{localizedOptions.filter(definition => configured(config.options[definition.key])).map(definition => <tr key={definition.key}><td title={tr(definition.hint)}>--{definition.key}</td><td className="pi-selectable">{Array.isArray(config.options[definition.key]) ? (config.options[definition.key] as string[]).join('\n') : String(config.options[definition.key])}</td><td><button type="button" aria-label={tr("移除参数 --{0}", [definition.key])} title={tr("清除此参数")} onClick={() => option(definition.key, undefined)}>↺</button></td></tr>)}</tbody></table></details>
        <div className="pi-project-target"><div className="pi-grid"><Field label={tr("项目")}><Select aria-label={tr("添加步骤的项目")} value={projectId} onChange={event => { const selected = projects.find(project => project.id === event.target.value); setProjectId(selected?.id ?? ''); setFlowId(selected?.flows[0]?.id ?? ''); }}><option value="">{tr("选择项目")}</option>{projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}</Select></Field><Field label={tr("流程")}><Select aria-label={tr("添加步骤的流程")} value={flowId} onChange={event => setFlowId(event.target.value)}><option value="">{tr("选择流程")}</option>{projects.find(project => project.id === projectId)?.flows.map(flow => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</Select></Field></div><CapabilityButton permission="workspace.write" type="button" disabled={Boolean(generated.error || !projectId || !flowId || busy)} title={generated.error || (!flowId ? tr("请选择已授权的项目与流程") : tr("追加为未保存的本地命令步骤"))} onClick={() => void act('append', async () => { await sdk.workspace.appendCommand({ projectId, flowId, name: tr("构建 {0}", [displayName(config)]).slice(0, 64), command: generated.command, cwd: config.cwd, kind: kindForShell[config.shell] }); setNotice(tr("已添加为流程步骤")); })}>{tr("添加为流程步骤")}</CapabilityButton></div>
      </section>
    </main>
    <footer className="pi-command-footer"><button type="button" className="pi-footer-status" title={dirty && !context?.permissions.includes('storage') ? tr("未授权插件存储, 关闭后不保留配置") : tr("查看命令预览")} onClick={() => setPage('command')}>{tr("命令预览")}</button><span className="pi-spacer" /><CapabilityButton permission="ui.clipboard" type="button" className="primary" disabled={Boolean(generated.error || busy)} title={generated.error || tr("复制完整命令")} onClick={() => void act('copy', async () => { await sdk.ui.copyText(generated.command); setNotice(tr("命令已复制")); })}>{tr("复制命令")}</CapabilityButton></footer>
    {editing && <OptionValuesEditor definition={editing} values={optionList(config, editing.key)} platform={config.platform} sdk={sdk} onClose={() => setEditing(null)} onSave={values => { option(editing.key, values.length ? values : undefined); setEditing(null); }} />}
    {versionEditing && <VersionEditor sdk={sdk} name={displayName(config)} onClose={() => setVersionEditing(false)} onUse={path => { option('version-file', path); setVersionEditing(false); }} />}
    {importing && <ImportCommand sdk={sdk} platform={config.platform} cwd={config.cwd} projects={projects} projectId={projectId} onClose={() => setImporting(false)} onImport={value => { setConfig(value); setDirty(true); setImporting(false); setError(''); setNotice(tr("命令已导入")); setPage('configuration'); setGroup('output'); setSearch(''); setConfiguredOnly(false); }} />}
    {templatesOpen&&<TemplateManager sdk={sdk} config={config} library={templateLibrary} onSave={saveTemplates} onRefresh={refreshTemplates} onClose={()=>setTemplatesOpen(false)} onLoad={template=>{setConfig(applyTemplate(config,template));setDirty(true);setError('');setNotice(tr("已载入模板: {0}", [template.name]));setTemplatesOpen(false);}}/>}
    {newConfig && <Modal title={tr("新建构建配置")} onClose={() => setNewConfig(false)} footer={<><button type="button" onClick={() => setNewConfig(false)}>{tr("取消")}</button><button type="button" className="primary" onClick={() => { let next = newPyInstallerConfig(config.platform); next.python = config.python; next.launcher = { kind: 'python', executable: config.python, args: [] }; const template=templateLibrary.templates.find(t=>t.id===newTemplateId);if(template)next=applyTemplate(next,template);setConfig(next); setDirty(true); setError(''); setNotice(template?tr("已使用模板: {0}", [template.name]):''); setPage('configuration'); setSearch(''); setConfiguredOnly(false); setNewConfig(false); }}>{tr("新建")}</button></>}><Field label={tr("使用模板")} hint={tr("空白配置保留当前 Python; 模板只设置它保存的字段.")}><Select aria-label={tr("新建配置使用模板")} value={newTemplateId} onChange={event=>setNewTemplateId(event.target.value)}><option value="">{tr("空白配置(保留 Python)")}</option>{templateLibrary.templates.map(template=><option key={template.id} value={template.id}>{template.name}{templateLibrary.defaultId===template.id?tr("· 默认"):''}</option>)}</Select></Field></Modal>}
  </div></PluginAccess>;
}

export function PyInstallerPlugin({sdk}:Props){return <PluginLanguage sdk={sdk}><PyInstallerPluginView sdk={sdk}/></PluginLanguage>;}
