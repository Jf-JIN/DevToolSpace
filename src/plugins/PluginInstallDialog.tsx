import { PluginIcon } from './PluginIcon';
import { t as tr } from "../i18n";
import { choosePluginFolder } from './folder-loader';
import { choosePluginImportFile } from './file-loader';
import { parsePluginImport,parsePluginJson } from './import-package';
import { useState, useRef, useEffect } from 'react';
import { chooseDevelopmentDirectory, forgetDevelopmentDirectory } from './usePluginDevelopment';
import type { DeveloperDirectory } from './development';
import { parsePluginFolder } from '../plugin-sdk/folder';
import { CORE_PERMISSIONS } from '../plugin-sdk/permissions';
import { Select } from '../components/Select';
import { Modal } from '../components/Modal';
import { Icon } from '../components/Icon';
import { useFeedback } from '../components/Feedback';
import { useWorkspace } from '../stores/WorkspaceStore';
import { normalizeGrant } from './permissions';
import { usePlugins } from './PluginProvider';
import { PluginGrants } from './PluginGrants';
import type { PluginGrant, PluginPackage } from './types';
export function PluginInstallDialog({ initial, onClose, developer=false, reviewId }: { initial?: PluginPackage; onClose: () => void; developer?:boolean; reviewId?:string }) {
  const { service, development } = usePlugins(), { projectId } = useWorkspace(), { toast } = useFeedback();
  const directory=useRef<DeveloperDirectory|null>(null),attached=useRef(false);
  useEffect(()=>()=>{if(directory.current&&!attached.current)void forgetDevelopmentDirectory(directory.current.token).catch(()=>undefined);},[]);
  const [text, setText] = useState(initial ? JSON.stringify(initial, null, 2) : ''), [packs, setPacks] = useState<PluginPackage[]>(initial ? [initial] : []);
  const [filename, setFilename] = useState(''), [selected, setSelected] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState('');
  function defaultGrant(pack: PluginPackage): PluginGrant {
    const old = service.get(pack.manifest.id), declared = pack.manifest.permissions.map(p => p.name);
    return { permissions: old ? old.grants.permissions.filter(name => declared.includes(name)) : declared.filter(name => name.startsWith('ui.') || name === 'workspace.read' || name === 'storage'), projects: old?.grants.projects ?? (projectId ? [projectId] : []), readPaths: old?.grants.readPaths ?? [] };
  }
  const [grants, setGrants] = useState<Record<string, PluginGrant>>(initial ? { [initial.manifest.id]: defaultGrant(initial) } : {});
  function review(next:PluginPackage[]) {
    setPacks(next); setGrants(Object.fromEntries(next.map(pack => [pack.manifest.id, defaultGrant(pack)]))); setSelected(0); setError('');
  }
  function check(input: string) {
    try {
      review(parsePluginJson(input,Object.keys(CORE_PERMISSIONS)));
    } catch (reason) { setPacks([]); setError(tr((reason as Error).message)); }
  }
  async function folder(bundled:boolean){setBusy(true);setError('');try{const result=await choosePluginFolder(bundled);if(result){setFilename(result.path);setText(JSON.stringify(result.pack,null,2));check(JSON.stringify(result.pack));}}catch(error){setError(String(error));}finally{setBusy(false);}}
  async function loadDevelopment(){setBusy(true);setError('');try{const result=await chooseDevelopmentDirectory();if(result){if(directory.current)void forgetDevelopmentDirectory(directory.current.token).catch(()=>undefined);directory.current=result;setFilename(result.path);const pack=parsePluginFolder(result.files,Object.keys(CORE_PERMISSIONS));setText(JSON.stringify(pack,null,2));check(JSON.stringify(pack));}}catch(error){setError(String(error));}finally{setBusy(false);}}
  async function pick() {
    setBusy(true);
    try { const file = await choosePluginImportFile(); if (file) { setPacks([]); setText(''); setError(''); setFilename(file.path); const next=await parsePluginImport(file.contents,file.path,Object.keys(CORE_PERMISSIONS)); setText(JSON.stringify(next.length===1?next[0]:next,null,2)); review(next); } }
    catch (reason) { setPacks([]); setError(tr(reason instanceof Error ? reason.message : String(reason))); } finally { setBusy(false); }
  }
  const pack = packs[selected], old = pack ? service.get(pack.manifest.id) : undefined;
  return <Modal title={developer?tr('Load development plugin'):reviewId?tr('Review development permissions'):tr("Install plugin")} onClose={() => { if (!busy) onClose(); }} wide><div className="modal-body plugin-install-body">
    {developer ? <div className="button-row"><button className="button" disabled={busy} onClick={()=>void loadDevelopment()}><Icon name="folder" size={15}/>{tr("Choose development directory")}</button><span className="muted ellipsis" title={filename}>{filename.split(/[\\/]/).pop()}</span></div> : !reviewId && <>
    <div className="button-row"><button className="button" disabled={busy} onClick={()=>void folder(false)}><Icon name="folder" size={15}/>{tr("Load source directory")}</button><button className="button" disabled={busy} onClick={()=>void folder(true)}><Icon name="code" size={15}/>{tr("Load built JavaScript")}</button><button className="button" disabled={busy} onClick={() => void pick()}><Icon name="folder" size={15} />{tr("Import ZIP / JSON package")}</button><span className="muted ellipsis" title={filename}>{filename.split(/[\\/]/).pop()}</span></div>
    <details className="plugin-package-source" open={!text && !packs.length}><summary>{tr("JSON manifest")}</summary><textarea aria-label={tr("Plugin package JSON")} disabled={busy} spellCheck={false} value={text} onChange={event => { setText(event.target.value); setPacks([]); setError(''); }} /><button className="button small" disabled={!text.trim() || busy} onClick={() => check(text)}>{tr("Validate plugin package")}</button></details>
    </>}
    {pack && <><div className="plugin-install-identity"><PluginIcon icon={pack.manifest.icon} size={24} /><div><strong>{pack.manifest.name}</strong><span className="muted">{old ? `${old.pack.manifest.version} → ` : ''}{pack.manifest.version} · {pack.manifest.author || tr("Unknown author")}</span></div>{old && <span className="subtle-tag">{tr("Update")}</span>}{packs.length > 1 && <Select aria-label={tr("Review plugins to install")} value={selected} onChange={event => setSelected(Number(event.target.value))}>{packs.map((item, index) => <option key={item.manifest.id} value={index}>{item.manifest.name}</option>)}</Select>}</div>
      <div className="plugin-install-points">{Object.entries(pack.manifest.contributes).flatMap(([area, entries]) => entries.map(link => <span className="subtle-tag" key={area + link.id} title={pack.manifest.description}>{({ navigation: tr("Navigation"), project: tr("Projects"), toolbar: tr("Toolbar"), step: tr("Steps") } as Record<string, string>)[area]} · {link.title}</span>))}</div>
      <PluginGrants key={pack.manifest.id} pack={pack} value={grants[pack.manifest.id]} previous={old?.grants} onChange={grant => setGrants(current => ({ ...current, [pack.manifest.id]: grant }))} /></>}
    {error && <div className="notice notice-error" role="alert">{error}</div>}
  </div><div className="modal-footer"><span className="muted">{packs.length ? tr("{0} plugins",[packs.length]) : ''}</span><button className="button" disabled={busy} onClick={onClose}>{tr("Cancel")}</button><button className="button primary" disabled={!packs.length || busy} onClick={() => {
    try { const approved = packs.map(item => ({ pack: item, grant: normalizeGrant(item, grants[item.manifest.id]) })); for (const item of approved) { if(reviewId) development.controller.approve(reviewId,item.pack,item.grant); else { service.install(item.pack,item.grant); if(developer&&directory.current){development.controller.attach(item.pack.manifest.id,directory.current);attached.current=true;} } } toast(tr("Installed {0} plugins",[approved.length])); onClose(); }
    catch (reason) { setError((reason as Error).message); }
  }}>{old ? tr("Update plugin") : tr("Install and enable")}</button></div></Modal>;
}
