import { t as tr } from "../../i18n";
import { Select } from '../../components/Select';
import { useRef, useState } from 'react';
import { api } from '../../api/client';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { useFeedback } from '../../components/Feedback';
import { Field, PathInput, EmptyState } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import type { SshBinding, SshConfig, WorkProject } from '../../types';
import { errorText } from '../../utils/format';

export function BindingManager({ project }: { project: WorkProject }) {
  const store = useWorkspace(); const { toast, confirm } = useFeedback();
  const [selectedId, setSelectedId] = useState(project.ssh_bindings[0]?.binding_id ?? '');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ key: string; message: string; error: boolean } | null>(null);
  const [fingerprint, setFingerprint] = useState<{ key: string; value: string } | null>(null);
  const binding = project.ssh_bindings.find(b => b.binding_id === selectedId) ?? project.ssh_bindings[0];
  const key = binding ? `${binding.binding_id}|${JSON.stringify(binding.config)}` : '';
  const currentKey = useRef(key); currentKey.current = key;
  function edit(update: (binding: SshBinding) => void) { if (binding) store.updateProject(project.project_id, p => { const current = p.ssh_bindings.find(b => b.binding_id === binding.binding_id); if (current) update(current); }); }
  function config(update: (config: SshConfig) => void) { edit(binding => update(binding.config)); }
  async function add() {
    if (busy) return; setBusy('add');
    try { const names = new Set(project.ssh_bindings.map(b => b.name)); let name = tr("New server"); let index = 2; while (names.has(name)) name = tr("New server {0}",[index++]);
      const created = await api.createBinding(name, project.environment); store.updateProject(project.project_id, p => { p.ssh_bindings.push(created); }); setSelectedId(created.binding_id);
    } catch (error) { toast(errorText(error), true); } finally { setBusy(''); }
  }
  async function remove() {
    if (!binding) return;
    const references = project.flows.flatMap(f => f.steps).filter(s => 'binding_id' in s.step_config.body.config && s.step_config.body.config.binding_id === binding.binding_id);
    if (references.length) { toast(tr("Used by {0} steps. Change their target servers first.",[references.length]), true); return; }
    if (await confirm({ title: tr("Delete server “{0}”?",[binding.name]), description: tr("Only the local connection configuration is deleted; history remains."), danger: true, label: tr("Delete configuration") })) store.updateProject(project.project_id, p => { p.ssh_bindings = p.ssh_bindings.filter(b => b.binding_id !== binding.binding_id); });
  }
  async function test(probe: boolean) {
    if (!binding || busy) return; const requested = key; setBusy(probe ? 'probe' : 'test'); setResult(null);
    try {
      if (probe) { const value = await api.probeHost(binding.config.host, binding.config.port); if (currentKey.current === requested) setFingerprint({ key: requested, value }); }
      else { await api.testBinding(binding.config); if (currentKey.current === requested) setResult({ key: requested, message: tr("Connection and authentication succeeded (simulated; no real network connection)."), error: false }); }
    } catch (error) { if (currentKey.current === requested) setResult({ key: requested, message: errorText(error), error: true }); }
    finally { setBusy(''); }
  }
  return <div className="binding-manager"><div className="section-toolbar"><div><h3>{tr("Target servers")}<span className="count-label">{project.ssh_bindings.length} {tr("servers")}</span></h3><p>{tr("Configure project SSH targets referenced by remote steps.")}</p></div><button className="button primary small" disabled={Boolean(busy)} onClick={() => void add()}><Icon name="plus" size={15} />{busy === 'add' ? tr("Adding…") : tr("Add server")}</button></div>
    {!binding ? <EmptyState icon="server" title={tr("No target servers yet")} description={tr("Local flows need no server. Add an SSH server to configure remote commands and file transfers.")}><button className="button" disabled={Boolean(busy)} onClick={() => void add()}>{busy === 'add' ? tr("Adding…") : tr("Add first server")}</button></EmptyState> : <div className="binding-columns"><div className="binding-list">{project.ssh_bindings.map(item => <button key={item.binding_id} className={`binding-card ${binding.binding_id === item.binding_id ? 'selected' : ''}`} onClick={() => setSelectedId(item.binding_id)}><span className="server-card-icon"><Icon name="server" size={21} /></span><span><strong>{item.name}</strong><small>{item.config.host ? `${item.config.username}@${item.config.host}:${item.config.port}` : tr("No connection address entered")}</small><span className="environment-badge">{item.env_name}</span></span><Icon name="chevron" size={15} /></button>)}<p className="panel-footnote"><Icon name="info" size={14} />{tr("Select a target binding for each remote step")}</p></div>
      <div className="binding-editor"><div className="editor-heading"><Icon name="server" size={22} /><div><h3>{tr("Connection settings")}</h3><p>{binding.name}</p></div><button className="icon-button danger-text editor-enabled" title={tr("Delete server configuration")} aria-label={tr("Delete server configuration")} disabled={Boolean(busy)} onClick={() => void remove()}><Icon name="trash" size={17} /></button></div>
      <fieldset disabled={Boolean(busy)} className="editor-body"><div className="form-grid two"><Field label={tr("Server name")}><input aria-label={tr("Server name")} value={binding.name} maxLength={64} onChange={event => edit(b => { b.name = event.target.value; })} /></Field><Field label={tr("Environment")}><Select aria-label={tr("Server environment")} value={binding.env_name} onChange={event => edit(b => { b.env_name = event.target.value; })}>{store.workspace!.settings.environments.map(env => <option key={env.name}>{env.name}</option>)}</Select></Field></div>
      <div className="form-grid address-grid"><Field label={tr("Host address")}><input aria-label={tr("Host address")} autoComplete="off" placeholder={tr("For example, 192.168.1.10")} value={binding.config.host} onChange={event => config(c => { c.host = event.target.value; })} /></Field><Field label={tr("Port")}><input aria-label={tr("SSH port")} type="number" min="1" max="65535" value={binding.config.port} onChange={event => config(c => { c.port = Number(event.target.value); })} /></Field></div>
      <div className="form-grid two"><Field label={tr("Login username")}><input aria-label={tr("Login username")} autoComplete="off" value={binding.config.username} onChange={event => config(c => { c.username = event.target.value; })} /></Field><Field label={tr("Authentication method")}><Select aria-label={tr("Authentication method")} value={binding.config.auth.type} onChange={event => config(c => { c.auth = event.target.value === 'Agent' ? { type: 'Agent' } : { type: event.target.value as 'PrivateKeyFile' | 'PasswordEnv', value: '' }; })}><option value="Agent">SSH Agent</option><option value="PrivateKeyFile">{tr("OpenSSH private key file")}</option><option value="PasswordEnv">{tr("Password environment variable")}</option></Select></Field></div>
      {binding.config.auth.type === 'PrivateKeyFile' && <Field label={tr("Private key file")} hint={tr("Load encrypted keys into SSH Agent first. Configuration stores only the path.")}><PathInput kind="file" label={tr("Private key file")} value={binding.config.auth.value} onChange={value => config(c => { c.auth = { type: 'PrivateKeyFile', value }; })} /></Field>}
      {binding.config.auth.type === 'PasswordEnv' && <Field label={tr("Password environment variable name")} hint={tr("Store only the variable name; read the application environment when connecting. Restart after changing system environment variables.")}><input aria-label={tr("Password environment variable name")} autoComplete="off" placeholder={tr("For example, DEPLOY_SSH_PASSWORD")} value={binding.config.auth.value} onChange={event => config(c => { c.auth = { type: 'PasswordEnv', value: event.target.value }; })} /></Field>}
      <div className="section-label">{tr("Server identity")}</div><Field label={tr("Verified SHA256 host key fingerprint")} hint={tr("Verify through the server console or another trusted channel. Mismatching fingerprints are rejected.")}><input className="mono" aria-label={tr("Host key fingerprint")} placeholder="SHA256:..." value={binding.config.host_key_sha256} onChange={event => config(c => { c.host_key_sha256 = event.target.value.trim(); })} /></Field>
      {fingerprint?.key === key && <div className="fingerprint-result"><strong>{tr("Fingerprint supplied by the server")}</strong><code>{fingerprint.value}</code><p>{tr("Verify through a trusted channel before trusting this fingerprint locally.")}</p><button className="button small" onClick={() => config(c => { c.host_key_sha256 = fingerprint.value; })}><Icon name="check" size={14} />{tr("Verified; use this fingerprint")}</button></div>}
      <div className="button-row"><button className="button" disabled={Boolean(busy)} onClick={() => void test(true)}><Icon name="search" size={16} />{busy === 'probe' ? tr("Fetching data…") : tr("Fetch fingerprint for verification")}</button><button className="button" disabled={Boolean(busy)} onClick={() => void test(false)}><Icon name="link" size={16} />{busy === 'test' ? tr("Testing connection…") : tr("Test connection")}</button></div>
      <p className="field-hint">{tr("Interactive preview: connections can succeed, fail or time out. Choose results in the simulator.")}</p>
      {result?.key === key && <div role="status" className={`notice ${result.error ? 'notice-error' : 'notice-success'}`}><Icon name={result.error ? 'warning' : 'check'} size={17} /><span>{result.message}</span></div>}
      </fieldset></div></div>}
  </div>;
}
