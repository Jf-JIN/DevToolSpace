import { t as tr } from "../../i18n";
import { useWorkspace } from '../../stores/WorkspaceStore';
import { Icon } from '../../components/Icon';
import { selectServer } from '../../utils/ui-model';
export function TargetServerPicker() {
  const store = useWorkspace(); const project = store.project!;
  return <div className="simple-page"><div className="section-toolbar"><span /><button className="button small" onClick={() => store.setPage('servers')}><Icon name="server" size={15} />{tr("Manage servers")}</button></div><div className="data-table target-server-table"><div className="table-head"><span /><span>{tr("Servers")}</span><span>{tr("Address")}</span><span>{tr("Authentication")}</span></div>{(store.workspace!.servers ?? []).map(server => {
    const binding = project.ssh_bindings.find(b => project.server_refs?.[b.binding_id] === server.binding_id); const used = binding && project.flows.some(f => (f.targets?.mode === 'selected' && f.targets.bindingIds.includes(binding.binding_id)) || f.steps.some(s => s.targets?.mode === 'selected' && s.targets.bindingIds.includes(binding.binding_id)));
    return <label className="table-row" key={server.binding_id} title={used ? tr("This server is explicitly selected by a flow or step. Change its execution targets before deselecting.") : server.name}><input type="checkbox" aria-label={tr("Select target server {0}",[server.name])} checked={Boolean(binding)} disabled={Boolean(used)} onChange={e => store.updateProject(project.project_id, p => { if (e.target.checked) selectServer(p, server); else { p.ssh_bindings = p.ssh_bindings.filter(b => b.binding_id !== binding!.binding_id); delete p.server_refs?.[binding!.binding_id]; } })} /><strong>{server.name}</strong><code>{server.config.username}@{server.config.host}:{server.config.port}</code><span>{server.config.auth.type === 'Agent' ? 'SSH Agent' : server.config.auth.type === 'PrivateKeyFile' ? tr("Private key") : server.config.auth.type === 'Password' ? tr("Password") : tr("Password variable")}</span></label>;
  })}{!store.workspace!.servers?.length && <div className="table-empty">{tr("No servers")}</div>}</div></div>;
}
