import { t as tr } from "../i18n";
import { sortDragProps, moveToTarget } from '../utils/drag-order';
import { ServerDialog } from '../features/servers/ServerDialog';
import { Select } from '../components/Select';
import { MenuPicker } from '../components/MenuPicker';
import { useState } from 'react';
import { useWorkspace, usePageMemory } from '../stores/WorkspaceStore';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { Field } from '../components/Fields';
import { Icon } from '../components/Icon';
import { HeaderSlot } from '../layouts/AppShell';
import { api } from '../api/client';
import type { SshBinding } from '../types';
import { errorText } from '../utils/format';
import { previewId } from '../utils/id';
import { removeServer, serverReferences, updateServer } from '../utils/ui-model';
export function ServersPage() {
  const store = useWorkspace(); const { toast, confirm } = useFeedback();
  const [projectId, setProjectId] = usePageMemory('servers:projectId', ''); const [editing, setEditing] = useState<SshBinding | null>(null); const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<SshBinding | null>(null); const [replacement, setReplacement] = useState('');
  const workspace = store.workspace!; const servers = workspace.servers ?? [];
  const [sort, setSort] = usePageMemory('servers:sort', 'manual');
  const visibleServers = servers.filter(server => !projectId || serverReferences(workspace, server.binding_id).some(ref => ref.project.project_id === projectId));
  function move(serverId: string, delta: number) {
    const index = visibleServers.findIndex(server => server.binding_id === serverId), target = visibleServers[index + delta];
    if (index < 0 || !target) return;
    setSort('manual');
    store.update(w => {
      const all = w.servers!; const from = all.findIndex(s => s.binding_id === serverId), to = all.findIndex(s => s.binding_id === target.binding_id);
      [all[from], all[to]] = [all[to], all[from]];
    });
  }
  function applySort(order: string) {
    setSort(order); if (order === 'manual') return;
    const direction = order.endsWith('desc') ? -1 : 1;
    store.update(w => { w.servers?.sort((a, b) => direction * (order.startsWith('address')
      ? a.config.host.localeCompare(b.config.host, 'zh-CN', { numeric: true, sensitivity: 'base' }) || a.config.port - b.config.port || a.config.username.localeCompare(b.config.username)
      : a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }))); });
  }
  async function add() { setCreating(true); try { const binding = await api.createBinding(tr("New server"), workspace.settings.environments[0].name); setEditing(binding); } catch (e) { toast(errorText(e), true); } finally { setCreating(false); } }
  function copy(server: SshBinding) {
    const binding = structuredClone(server);
    binding.binding_id = previewId(); binding.config.config_id = previewId();
    let suffix = tr(" Copy"), number = 2;
    while (servers.some(item => item.name === server.name.slice(0, 64 - suffix.length) + suffix)) suffix = tr(" Copy {0}",[number++]);
    binding.name = server.name.slice(0, 64 - suffix.length) + suffix;
    setEditing(binding);
  }
  async function remove(server: SshBinding) {
    const refs = serverReferences(workspace, server.binding_id);
    if (refs.some(ref => ref.steps.length || ref.flows.length)) { setReplacement(''); setRemoving(server); return; }
    if (await confirm({ title: tr("Delete server “{0}”?",[server.name]), description: tr("Remove connection configuration and project selection; keep history."), label: tr("Delete server"), danger: true })) store.update(w => removeServer(w, server.binding_id));
  }
  return <div className="page-content servers-page"><HeaderSlot context><Select aria-label={tr("Server project filter")} title={tr("Project")} value={projectId} onChange={e => setProjectId(e.target.value)}><option value="">{tr("All projects")}</option>{workspace.projects.map(p => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}</Select></HeaderSlot><HeaderSlot><MenuPicker label={tr("Sort")} ariaLabel={tr("Server sorting")} title={tr("Reorder all servers; save to retain the order")} value={sort} options={[{value:"manual",label:tr("Manual order")},{value:"name-asc",label:tr("Name ascending")},{value:"name-desc",label:tr("Name descending")},{value:"address-asc",label:tr("Address ascending")},{value:"address-desc",label:tr("Address descending")}]} onSelect={applySort} /><button className="button primary" disabled={creating} onClick={() => void add()}><Icon name="plus" size={15} />{tr("Add server")}</button></HeaderSlot><div className="data-table server-table"><div className="table-head"><span>{tr("Servers")}</span><span>{tr("Address")}</span><span>{tr("Authentication")}</span><span>{tr("Projects")}</span><span>{tr("Actions")}</span></div>{visibleServers.map((server, index) => {
    const refs = serverReferences(workspace, server.binding_id); return <div key={server.binding_id} className="table-row" {...sortDragProps("server",server.binding_id,(a,b)=>{setSort("manual");store.update(w=>moveToTarget(w.servers!,a,b,s=>s.binding_id));})}><button className="project-link" onClick={() => setEditing(structuredClone(server))}><Icon name="server" size={17} />{server.name}</button><code>{server.config.username}@{server.config.host || '—'}:{server.config.port}</code><span>{server.config.auth.type === 'Agent' ? 'SSH Agent' : server.config.auth.type === 'PrivateKeyFile' ? tr("Private key") : server.config.auth.type === 'Password' ? tr("Password") : tr("Password variable")}</span><span title={refs.map(ref => ref.project.name).join('、')}>{refs.length}</span><div className="button-row"><button className="icon-button" title={tr("Move server up")} aria-label={tr("Move server {0} up",[server.name])} disabled={index === 0} onClick={() => move(server.binding_id, -1)}><Icon name="up" size={14} /></button><button className="icon-button" title={tr("Move server down")} aria-label={tr("Move server {0} down",[server.name])} disabled={index === visibleServers.length - 1} onClick={() => move(server.binding_id, 1)}><Icon name="down" size={14} /></button><button className="icon-button" title={tr("Edit server")} aria-label={tr("Edit server {0}",[server.name])} onClick={() => setEditing(structuredClone(server))}><Icon name="edit" size={16} /></button><button className="icon-button" title={tr("Copy server")} aria-label={tr("Copy server {0}",[server.name])} onClick={() => copy(server)}><Icon name="copy" size={16} /></button><button className="icon-button danger-text" title={tr("Delete server")} aria-label={tr("Delete server {0}",[server.name])} disabled={store.running} onClick={() => void remove(server)}><Icon name="trash" size={16} /></button></div></div>;
  })}{servers.length === 0 && <div className="table-empty">{tr("No servers")}</div>}</div>{editing && <ServerDialog key={editing.binding_id} server={editing} onClose={() => setEditing(null)} onSave={server => { if (servers.some(item => item.binding_id !== server.binding_id && item.name === server.name)) { toast(tr("Server name already exists"), true); return; } const isNew = !servers.some(item => item.binding_id === server.binding_id); store.update(w => updateServer(w, server)); if (isNew) setProjectId(''); setEditing(null); }} />}
  {removing && <Modal title={tr("Delete server “{0}”",[removing.name])} onClose={() => setRemoving(null)}><div className="modal-body"><Field label={tr("Replacement server")} hint={tr("Existing steps will use the selected server, then the original connection is removed.")}><Select aria-label={tr("Replacement server")} value={replacement} onChange={e => setReplacement(e.target.value)}><option value="">{tr("Select")}</option>{servers.filter(s => s.binding_id !== removing.binding_id).map(s => <option key={s.binding_id} value={s.binding_id}>{s.name}</option>)}</Select></Field></div><div className="modal-footer"><button className="button" onClick={() => setRemoving(null)}>{tr("Cancel")}</button><button className="button danger-button" disabled={!replacement} onClick={() => { store.update(w => removeServer(w, removing.binding_id, replacement)); setRemoving(null); }}>{tr("Replace references and delete")}</button></div></Modal>}
  </div>;
}
