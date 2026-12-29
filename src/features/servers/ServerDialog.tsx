import { t as tr } from "../../i18n";
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { abortable, isAborted } from '../../utils/abortable';
import { errorText } from '../../utils/format';
import { Field, PathInput } from '../../components/Fields';
import { Select } from '../../components/Select';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/Icon';
import type { SshBinding } from '../../types';

export function ServerDialog({ server, onSave, onClose }: { server: SshBinding; onSave: (server: SshBinding) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(server), [busy, setBusy] = useState('');
  const [result, setResult] = useState<{ error: boolean; message: string } | null>(null), [fingerprint, setFingerprint] = useState('');
  const [password, setPassword] = useState(''), [showPassword, setShowPassword] = useState(false), [hasPassword, setHasPassword] = useState(false), [help, setHelp] = useState(false);
  const request = useRef<AbortController | null>(null);
  const identity = JSON.stringify([draft.config.config_id, draft.config.host, draft.config.port, draft.config.username, draft.config.auth.type]);
  useEffect(() => { let active = true; setHasPassword(false); if (draft.config.auth.type === 'Password') void api.sshPasswordStatus(draft.config).then(value => { if (active) setHasPassword(value); }).catch(() => undefined); return () => { active = false; }; }, [identity]);
  useEffect(() => () => request.current?.abort(), []);
  function edit(fn: (s: SshBinding) => void) { setDraft(old => { const next = structuredClone(old); fn(next); return next; }); setResult(null); setFingerprint(''); }
  function cancel() { request.current?.abort(); request.current = null; setBusy(''); }
  function close() { cancel(); onClose(); }
  async function remember(signal: AbortSignal) { if (draft.config.auth.type === 'Password' && password) { await abortable(() => api.setSshPassword(draft.config, password), signal); setHasPassword(true); } }
  async function test(probe: boolean) {
    if (request.current) return; const controller = new AbortController(); request.current = controller; setBusy(probe ? 'probe' : 'test'); setResult(null);
    try {
      if (probe) { const value = await api.probeHost(draft.config.host, draft.config.port, controller.signal); if (request.current === controller) setFingerprint(value); }
      else { await remember(controller.signal); await api.testBinding(draft.config, controller.signal); if (request.current === controller) setResult({ error: false, message: tr("Connection and authentication succeeded") }); }
    } catch (error) { if (!isAborted(error) && request.current === controller) setResult({ error: true, message: errorText(error) }); }
    finally { if (request.current === controller) { request.current = null; setBusy(''); } }
  }
  async function save() {
    if (!draft.name.trim() || !draft.config.host.trim() || !draft.config.username.trim() || !Number.isInteger(draft.config.port) || draft.config.port < 1 || draft.config.port > 65535) { setResult({ error: true, message: tr("Enter a name, address, username and valid port.") }); return; }
    const controller = new AbortController(); request.current = controller; setBusy('save');
    try { await remember(controller.signal); if (request.current === controller) onSave({ ...draft, name: draft.name.trim() }); }
    catch (error) { if (!isAborted(error) && request.current === controller) setResult({ error: true, message: errorText(error) }); }
    finally { if (request.current === controller) { request.current = null; setBusy(''); } }
  }
  return <Modal title={tr("Server connection")} wide onClose={close}><div className="modal-body"><fieldset disabled={Boolean(busy)} className="server-form">
    <Field label={tr("Name")}><input aria-label={tr("Server name")} value={draft.name} maxLength={64} onChange={e => edit(s => { s.name = e.target.value; })} /></Field>
    <div className="form-grid address-grid"><Field label={tr("Host address")}><input aria-label={tr("Host address")} autoComplete="off" value={draft.config.host} onChange={e => edit(s => { s.config.host = e.target.value; })} /></Field><Field label={tr("Port")}><input aria-label={tr("SSH port")} type="number" min="1" max="65535" value={draft.config.port} onChange={e => edit(s => { s.config.port = Number(e.target.value); })} /></Field></div>
    <div className="form-grid two"><Field label={tr("Username")}><input aria-label={tr("Login username")} value={draft.config.username} autoComplete="off" onChange={e => edit(s => { s.config.username = e.target.value; })} /></Field><Field label={tr("Authentication")}><div className="authentication-control"><Select aria-label={tr("Authentication method")} value={draft.config.auth.type} onChange={e => edit(s => { const type = e.target.value; s.config.auth = type === 'Agent' || type === 'Password' ? { type } : { type: type as 'PrivateKeyFile' | 'PasswordEnv', value: '' }; })}><option value="Agent">SSH Agent</option><option value="PrivateKeyFile">{tr("Private key file")}</option><option value="Password">{tr("Password")}</option><option value="PasswordEnv">{tr("Password environment variable")}</option></Select>{draft.config.auth.type === 'Agent' && <button className="icon-button" type="button" title={tr("Using SSH Agent")} aria-label={tr("Using SSH Agent")} onClick={() => setHelp(true)}><Icon name="info" size={16} /></button>}</div></Field></div>
    {draft.config.auth.type === 'PrivateKeyFile' && <Field label={tr("Private key file")} hint={tr("Store the path; encrypted keys can be loaded in SSH Agent.")}><PathInput kind="file" label={tr("Private key file")} value={draft.config.auth.value} onChange={value => edit(s => { s.config.auth = { type: 'PrivateKeyFile', value }; })} /></Field>}
    {draft.config.auth.type === 'Password' && <Field label={tr("Password")} hint={tr("Kept only in memory for this application session; never written to configuration, exports or logs. Enter again after restart.")}><div className="input-with-button"><input aria-label={tr("SSH password")} type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} placeholder={hasPassword ? tr("Set for this session; enter a new value to replace it") : tr("Enter login password")} onChange={e => setPassword(e.target.value)} /><button className="icon-button" type="button" title={showPassword ? tr("Hide password") : tr("Show password")} aria-label={showPassword ? tr("Hide SSH password") : tr("Show SSH password")} onClick={() => setShowPassword(!showPassword)}><Icon name={showPassword ? 'eyeoff' : 'eye'} size={16} /></button></div></Field>}
    {draft.config.auth.type === 'PasswordEnv' && <Field label={tr("Password environment variable key")} hint={tr("Store the variable name; read the application's environment when connecting.")}><input aria-label={tr("Password environment variable name")} value={draft.config.auth.value} onChange={e => edit(s => { s.config.auth = { type: 'PasswordEnv', value: e.target.value }; })} /></Field>}
    <Field label={tr("Host key fingerprint")} hint={tr("Verify the SHA256 fingerprint through the server console or a trusted channel.")}><input aria-label={tr("Host key fingerprint")} className="mono" value={draft.config.host_key_sha256} onChange={e => edit(s => { s.config.host_key_sha256 = e.target.value.trim(); })} /></Field>
    {fingerprint && <div className="fingerprint-result"><code>{fingerprint}</code><button className="button small" onClick={() => edit(s => { s.config.host_key_sha256 = fingerprint; })}>{tr("Verified; use fingerprint")}</button></div>}
    </fieldset><div className="button-row"><button className="button small" disabled={Boolean(busy)} onClick={() => void test(true)}>{busy === 'probe' ? tr("Fetching…") : tr("Get fingerprint")}</button><button className="button small" disabled={Boolean(busy)} onClick={() => void test(false)}>{busy === 'test' ? tr("Testing…") : tr("Test connection")}</button>{busy && <button className="button small" onClick={cancel}>{tr("Abort")}{busy === 'probe' ? tr("Get") : busy === 'save' ? tr("Actions") : tr("Test")}</button>}</div>
    {result && <div role="status" className={`notice ${result.error ? 'notice-error' : 'notice-success'}`}>{result.message}</div>}
    </div><div className="modal-footer"><button className="button" onClick={close}>{tr("Cancel")}</button><button className="button primary" disabled={Boolean(busy)} onClick={() => void save()}>{tr("OK")}</button></div>
    {help && <Modal title="SSH Agent" onClose={() => setHelp(false)}><div className="modal-body"><p>{tr("Agent uses keys already loaded on this computer; it does not read the server password. On Windows, enable the service in administrator PowerShell:")}</p><pre data-selectable>{"Set-Service ssh-agent -StartupType Manual\nStart-Service ssh-agent"}</pre><p>{tr("Then add your private key and check it under the same Windows account running this application:")}</p><pre data-selectable>{'ssh-add "./your-private-key"\nssh-add -l'}</pre><p>{tr("The corresponding public key must be in the server account's authorized_keys. Use a private key file or password if not using Agent.")}</p><a href="https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_keymanagement" target="_blank" rel="noreferrer">{tr("Microsoft OpenSSH documentation")}</a></div><div className="modal-footer"><button className="button primary" onClick={() => setHelp(false)}>{tr("Close")}</button></div></Modal>}
  </Modal>;
}
