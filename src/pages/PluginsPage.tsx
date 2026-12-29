import { PluginIcon } from '../plugins/PluginIcon';
import { PluginDevelopmentControls } from '../plugins/PluginDevelopmentControls';
import { developmentHost, openDeveloperTools } from '../plugins/usePluginDevelopment';
import { t as tr } from "../i18n";
import { usePageMemory } from '../stores/WorkspaceStore';
import { pluginFolderFiles } from '../plugin-sdk/folder';
import { zipFiles } from '../utils/archive';
import { Select } from '../components/Select';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Icon } from '../components/Icon';
import { EmptyState } from '../components/Fields';
import { useFeedback } from '../components/Feedback';
import { PluginInstallDialog } from '../plugins/PluginInstallDialog';
import { PluginSettingsDialog } from '../plugins/PluginSettingsDialog';
import { usePlugins } from '../plugins/PluginProvider';
import { pluginState } from '../plugins/service';
import type { PluginPackage } from '../plugins/types';
import { readCache } from '../utils/cache';
import { PLUGIN_CACHE_KEY } from '../plugins/types';
const stateLabels = { active: '已启用', limited: '部分授权', disabled: '已停用', error: '异常' };
export function PluginsPage() {
  const { service, snapshot, development, catalogError, openPanel, openWindow, settingsRequest, consumeSettingsRequest } = usePlugins(); const { toast, confirm } = useFeedback();
  const [query, setQuery] = usePageMemory('plugins:query', ''), [filter, setFilter] = usePageMemory('plugins:filter', 'all');
  const [checked, setChecked] = usePageMemory<string[]>('plugins:checked', []), [installing, setInstalling] = useState<PluginPackage | true | null>(null), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ pluginId: string; tab: string } | null>(null);
  const [exportingDevkit, setExportingDevkit] = useState(false);
  const [developing,setDeveloping]=useState(false),[review,setReview]=useState<{id:string;pack:PluginPackage}|null>(null);
  const filtered = snapshot.plugins.filter(plugin => `${plugin.pack.manifest.name} ${plugin.pack.manifest.id} ${plugin.pack.manifest.author}`.toLowerCase().includes(query.toLowerCase()) && (filter === 'all' || pluginState(plugin, snapshot.errors) === filter));
  const chosen = checked.filter(id => snapshot.plugins.some(plugin => plugin.pack.manifest.id === id));
  const editedPlugin = editing ? snapshot.plugins.find(plugin => plugin.pack.manifest.id === editing.pluginId) : undefined;
  useEffect(() => {
    if (!settingsRequest) return;
    if (editing && editing.pluginId !== settingsRequest.pluginId) toast(tr("Close the current plugin settings first"), true);
    else if (snapshot.plugins.some(plugin => plugin.pack.manifest.id === settingsRequest.pluginId)) setEditing(settingsRequest);
    consumeSettingsRequest();
  }, [settingsRequest, editing, snapshot.plugins, consumeSettingsRequest, toast]);
  useEffect(() => { if (editing && !snapshot.plugins.some(plugin => plugin.pack.manifest.id === editing.pluginId)) setEditing(null); }, [snapshot.plugins, editing]);
  async function exportPackages(ids: string[]) {
    setBusy(true); try { const packs = snapshot.plugins.filter(plugin => ids.includes(plugin.pack.manifest.id)).map(plugin => plugin.pack); if (!packs.length) return;
      const files=packs.flatMap(pack=>Object.entries(pluginFolderFiles(pack)).map(([path,content])=>({path:pack.manifest.id+'/'+path,content})));
      if(await api.saveFile(zipFiles(files),packs.length===1?`${packs[0].manifest.id}.zip`:'devtoolspace-plugins.zip','application/zip'))toast(tr("Plugin directory ZIP exported"));
    } catch (reason) { toast((reason as Error).message, true); } finally { setBusy(false); }
  }
  async function exportDevkit() {
    setExportingDevkit(true);
    try {
      const { pluginDevkitArchive } = await import('../plugins/devkit');
      const bundle = await pluginDevkitArchive();
      if (await api.saveFile(bundle.contents, bundle.filename, bundle.mime)) toast(tr('Plugin development kit exported'));
    } catch (reason) { toast((reason as Error).message, true); }
    finally { setExportingDevkit(false); }
  }
  return <div className="plugin-manager"><div className="plugin-manager-toolbar"><div className="search-input"><Icon name="search" size={16} /><input aria-label={tr("Search plugins")} placeholder={tr("Search plugins")} value={query} onChange={event => setQuery(event.target.value)} /></div><Select aria-label={tr("Filter plugin state")} value={filter} onChange={event => setFilter(event.target.value)}><option value="all">{tr("All states")}</option>{Object.entries(stateLabels).map(([key, name]) => <option key={key} value={key}>{tr(name)}</option>)}</Select><span className="toolbar-spacer" />{chosen.length > 0 && <button className="button small" disabled={busy} onClick={() => void exportPackages(chosen)}><Icon name="export" size={14} />{tr("Export [")}{chosen.length}]</button>}<label className="checkbox-row" title={tr("Development directory access lasts until the app closes.")}><input type="checkbox" checked={development.snapshot.enabled} onChange={event=>development.controller.setEnabled(event.target.checked)}/>{tr("Developer mode")}</label>{development.snapshot.enabled&&<><button className="button small" disabled={!developmentHost.available()} title={!developmentHost.available()?tr("Development directories require the desktop application."):tr("Choose a folder containing manifest.json")} onClick={()=>setDeveloping(true)}><Icon name="folder" size={14}/>{tr("Load development directory")}</button><button className="icon-button" title={tr("Developer tools")} onClick={()=>void openDeveloperTools().catch(e=>toast(String(e),true))}><Icon name="code" size={16}/></button></>}<button className="button small" disabled={busy || exportingDevkit} title={tr("Export SDK, examples and bilingual development guides")} onClick={() => void exportDevkit()}><Icon name="export" size={14} />{exportingDevkit ? tr("Exporting development kit…") : tr("Export development kit")}</button><button className="button primary small" onClick={() => setInstalling(true)}><Icon name="plus" size={14} />{tr("Install plugin")}</button></div>
    {catalogError && <div className="notice notice-error" role="alert"><span>{catalogError}</span><button className="text-button" disabled={busy} onClick={async () => { setBusy(true); try { await api.saveText(readCache(PLUGIN_CACHE_KEY) ?? '', 'devtoolspace-plugins-backup.json'); } catch (reason) { toast((reason as Error).message, true); } finally { setBusy(false); } }}>{tr("Export original configuration")}</button></div>}
    <div className="plugin-catalog-heading"><label className="checkbox-row"><input type="checkbox" aria-label={tr("Select plugins in the current list")} checked={filtered.length > 0 && filtered.every(plugin => chosen.includes(plugin.pack.manifest.id))} ref={node => { if (node) node.indeterminate = filtered.some(plugin => chosen.includes(plugin.pack.manifest.id)) && !filtered.every(plugin => chosen.includes(plugin.pack.manifest.id)); }} onChange={event => setChecked(old => event.target.checked ? [...new Set([...old, ...filtered.map(plugin => plugin.pack.manifest.id)])] : old.filter(id => !filtered.some(plugin => plugin.pack.manifest.id === id)))} />{tr("Extensions [")}{filtered.length}]</label><span className="muted">{chosen.length > 0 && tr("Selected {0}",[chosen.length])}</span></div>
    <div className="plugin-catalog-content">{filtered.length ? <div className="plugin-grid">{filtered.map(plugin => { const manifest = plugin.pack.manifest, state = pluginState(plugin, snapshot.errors); return <article className={`plugin-card ${plugin.enabled ? '' : 'plugin-disabled'}`} key={manifest.id} data-plugin-id={manifest.id}>
      <div className="plugin-card-heading"><input type="checkbox" aria-label={tr("Select plugin {0}",[manifest.name])} checked={chosen.includes(manifest.id)} onChange={event => setChecked(old => event.target.checked ? [...new Set([...old, manifest.id])] : old.filter(id => id !== manifest.id))} /><PluginIcon icon={manifest.icon} size={22} className="plugin-icon" /><div><h3 title={manifest.description || manifest.id}>{manifest.name}</h3><span className="muted" title={manifest.id}>{manifest.version} · {manifest.author || tr("Unknown author")}</span></div><button role="switch" aria-checked={plugin.enabled} aria-label={tr("{0} plugin {1}",[plugin.enabled ? '停用' : '启用',manifest.name])} title={plugin.enabled ? tr("Disable plugin and close its windows") : tr("Enable plugin")} className={`toggle ${plugin.enabled ? 'on' : ''}`} onClick={() => service.setEnabled(manifest.id, !plugin.enabled)}><i /></button></div>
      <div className="plugin-card-status"><span className={`plugin-state-dot ${state}`} /><span>{tr(stateLabels[state])}</span><span className="toolbar-spacer" /><button className="text-button" title={tr("Edit plugin permissions")} onClick={() => setEditing({ pluginId: manifest.id, tab: 'permissions' })}>{tr("Permissions")}{plugin.grants.permissions.length}/{manifest.permissions.length}</button></div>
      <PluginDevelopmentControls pluginId={manifest.id} onReview={pack=>setReview({id:manifest.id,pack})}/>
      <div className="plugin-card-actions"><button className="button small" aria-label={tr("Open {0} tool window",[manifest.name])} disabled={!plugin.enabled} title={!plugin.enabled ? tr("Enable the plugin first") : tr("Open in right tool panel")} onClick={() => openPanel(manifest.id, plugin.pack.views[0].id)}><Icon name="play" size={13} />{tr("Open")}</button><button className="button small" aria-label={tr("Configure plugin {0}",[manifest.name])} onClick={() => setEditing({ pluginId: manifest.id, tab: 'overview' })}><Icon name="settings" size={13} />{tr("Settings")}</button><span className="toolbar-spacer" /><button className="icon-button" aria-label={tr("Open {0} in separate window",[manifest.name])} disabled={!plugin.enabled || !plugin.grants.permissions.includes('ui.window')} title={!plugin.enabled ? tr("Enable the plugin first") : !plugin.grants.permissions.includes('ui.window') ? tr("Grant separate-window permission first") : tr("Separate window")} onClick={() => void openWindow(manifest.id, plugin.pack.views[0].id)}><Icon name="external" size={15} /></button><button className="icon-button" aria-label={tr("Export plugin {0}",[manifest.name])} title={tr("Export plugin package")} disabled={busy} onClick={() => void exportPackages([manifest.id])}><Icon name="export" size={15} /></button><button className="icon-button danger-text" aria-label={tr("Uninstall plugin {0}",[manifest.name])} title={tr("Uninstall plugin")} onClick={async () => { if (await confirm({ title: tr("Uninstall “{0}”?",[manifest.name]), description: tr("Close plugin windows and delete plugin code, old versions and private settings. Existing flow steps remain."), label: tr("Uninstall"), danger: true })) service.remove(manifest.id); }}><Icon name="trash" size={15} /></button></div>
    </article>; })}</div> : <EmptyState icon="plugin" title={tr("No matching plugins")} description="" />}</div>
    {editing && editedPlugin && <PluginSettingsDialog key={editing.pluginId} plugin={editedPlugin} initialTab={editing.tab} onClose={() => setEditing(null)} onExport={() => exportPackages([editing.pluginId])} />}
    {developing&&<PluginInstallDialog developer onClose={()=>setDeveloping(false)}/>}
    {review&&<PluginInstallDialog initial={review.pack} reviewId={review.id} onClose={()=>setReview(null)}/>}
    {installing && <PluginInstallDialog initial={installing === true ? undefined : installing} onClose={() => setInstalling(null)} />}
  </div>;
}
