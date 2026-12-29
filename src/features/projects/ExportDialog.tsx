import { t as tr } from "../../i18n";
import { Select } from '../../components/Select';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { desktop } from '../../api/desktop';
import { Modal } from '../../components/Modal';
import { Field, Help } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { useFeedback } from '../../components/Feedback';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { createPackage, type ExchangeRequest, type ExchangeScope } from '../../utils/exchange';
import { prepareScriptBundle, scriptArtifact, type ExportFormat, type ScriptBundle } from '../../utils/script-export';
import type { ArchiveFormat } from '../../utils/archive';
import { errorText } from '../../utils/format';
import { isSaveCancelled, type SaveStage } from '../../utils/native-save';
const labels = { project: '项目', flow: '流程', step: '步骤' };
export function ExportDialog({ request, onClose }: { request: ExchangeRequest; onClose: () => void }) {
  const { workspace, projectId, flowId } = useWorkspace(); const { toast } = useFeedback();
  const [pid, setPid] = useState(request.projectId ?? projectId ?? workspace!.projects[0]?.project_id ?? '');
  const project = workspace!.projects.find(p => p.project_id === pid);
  const [fid, setFid] = useState(request.flowId ?? flowId ?? project?.flows[0]?.flow_id ?? '');
  const flow = project?.flows.find(f => f.flow_id === fid) ?? project?.flows[0];
  const [selected, setSelected] = useState<string[]>(request.kind === 'project' ? (request.projectId ? [request.projectId] : workspace!.projects.map(p => p.project_id)) : request.kind === 'flow' ? [flow?.flow_id ?? ''] : [request.stepId ?? flow?.steps[0]?.step_id ?? '']);
  const [dependencies, setDependencies] = useState(request.kind !== 'step');
  const [format, setFormat] = useState<ExportFormat>('json'); const [archive, setArchive] = useState<ArchiveFormat>('zip');
  const [includeFiles, setIncludeFiles] = useState(desktop.isNative());
  const [bundle, setBundle] = useState<ScriptBundle | null>(null); const [generating, setGenerating] = useState(false); const [scriptError, setScriptError] = useState('');
  const saveController = useRef<AbortController | null>(null); const stageRef = useRef<SaveStage>('selecting'); const alive = useRef(true);
  const [saveStage, setSaveStage] = useState<SaveStage>('selecting'); const [waitingLong, setWaitingLong] = useState(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; saveController.current?.abort(); }; }, []);
  const [previewPath, setPreviewPath] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const choices = request.kind === 'project' ? workspace!.projects.map(p => ({ id: p.project_id, name: p.name })) : request.kind === 'flow' ? project?.flows.map(f => ({ id: f.flow_id, name: f.name })) ?? [] : flow?.steps.map(s => ({ id: s.step_id, name: s.name })) ?? [];
  const ids = selected.filter(id => choices.some(c => c.id === id));
  const config = useMemo(() => {
    try { const scope: ExchangeScope = request.kind === 'project' ? { kind: 'project', ids } : request.kind === 'flow' ? { kind: 'flow', projectId: pid, ids } : { kind: 'step', projectId: pid, flowId: flow?.flow_id ?? '', ids };
      return { pack: createPackage(workspace!, scope, dependencies), error: '' };
    } catch (reason) { return { error: errorText(reason) }; }
  }, [workspace, request.kind, pid, flow?.flow_id, selected, dependencies]);
  useEffect(() => {
    setBundle(null); setScriptError(''); setError('');
    if (format === 'json' || !config.pack) { setGenerating(false); return; }
    let disposed = false; setGenerating(true);
    void prepareScriptBundle(config.pack, format, { includeLocalFiles: includeFiles, readScript: api.readScript }).then(result => { if (!disposed) setBundle(result); }).catch(reason => { if (!disposed) setScriptError(errorText(reason)); }).finally(() => { if (!disposed) setGenerating(false); });
    return () => { disposed = true; };
  }, [config.pack, format, includeFiles]);
  const output = useMemo(() => { if (!bundle) return null; try { return { artifact: scriptArtifact(bundle, archive), error: '' }; } catch (reason) { return { error: errorText(reason) }; } }, [bundle, archive]);
  const preview = bundle?.files.find(file => file.path === previewPath) ?? bundle?.files[0];
  const problem = error || config.error || scriptError || output?.error;
  useEffect(() => { setWaitingLong(false); if (!busy || saveStage !== 'selecting') return; const timer = setTimeout(() => setWaitingLong(true), 12000); return () => clearTimeout(timer); }, [busy, saveStage]);
  function requestClose() { if (saveController.current && stageRef.current === 'writing') return; saveController.current?.abort(); onClose(); }
  async function save() {
    if (!config.pack || busy || saveController.current) return; const controller = new AbortController(); saveController.current = controller; stageRef.current = 'selecting'; setSaveStage('selecting'); setBusy(true); setError('');
    const saveOptions = { signal: controller.signal, onStage: (stage: SaveStage) => { stageRef.current = stage; if (alive.current) setSaveStage(stage); } };
    try { let path: string | null;
      if (format === 'json') { const name = (choices.find(c => ids.includes(c.id))?.name ?? tr(labels[request.kind])).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'); path = await api.saveText(JSON.stringify(config.pack, null, 2), `${name}${ids.length > 1 ? tr("-Wait") + ids.length + tr("items") : ''}.json`, saveOptions); }
      else { if (!output?.artifact) return; const artifact = output.artifact; path = await api.saveFile(artifact.contents, artifact.filename, artifact.mime, saveOptions); }
      if (path && alive.current) { toast(tr("Exported")); onClose(); }
    } catch (reason) { if (alive.current && !isSaveCancelled(reason)) setError(errorText(reason)); } finally { if (saveController.current === controller) { saveController.current = null; if (alive.current) setBusy(false); } }
  }
  return <Modal title={tr("Export {0}",[tr(labels[request.kind])])} onClose={requestClose} wide><div className="modal-body exchange-body"><div className="exchange-controls">
    {request.kind !== 'project' && <Field label={tr("Projects")}><Select disabled={busy} aria-label={tr("Source project for export")} value={pid} onChange={e => { setPid(e.target.value); setSelected([]); }}>{workspace!.projects.map(p => <option key={p.project_id} value={p.project_id}>{p.name}</option>)}</Select></Field>}
    {request.kind === 'step' && <Field label={tr("Flows")}><Select disabled={busy} aria-label={tr("Source flow for export")} value={flow?.flow_id ?? ''} onChange={e => { setFid(e.target.value); setSelected([]); }}>{project?.flows.map(f => <option key={f.flow_id} value={f.flow_id}>{f.name}</option>)}</Select></Field>}
    <Field label={tr("Format")}><Select disabled={busy} aria-label={tr("Export format")} value={format} onChange={e => { setFormat(e.target.value as ExportFormat); setArchive(e.target.value === 'sh' ? 'tar' : 'zip'); }}><option value="json">{tr("JSON configuration")}</option><option value="cmd">{tr("CMD script")}</option><option value="sh">{tr("SH script")}</option></Select></Field>
    {bundle && bundle.files.length > 1 && <Field label={tr("Archive")}><Select disabled={busy} aria-label={tr("Script archive format")} value={archive} onChange={e => setArchive(e.target.value as ArchiveFormat)}><option value="zip">ZIP</option><option value="tar">TAR</option></Select></Field>}
    <Help text={format === 'json' ? tr("For migration and reimport; retains variables, environment, servers, dependencies and execution groups.") : tr("Steps export as readable sequential commands without a concurrency scheduler. Remote commands use ssh, transfers use scp and host verification uses ssh-keygen. Original interpreters are required. Multiple flows or companion scripts are archived with separate entry points; run-all runs them sequentially. Stop/continue policies remain. Retries, timeouts and shared tasks are provided by in-app execution.")} />
  </div><div className="exchange-options"><label className="checkbox-row"><input type="checkbox" disabled={busy} checked={ids.length === choices.length && !!choices.length} onChange={e => setSelected(e.target.checked ? choices.map(c => c.id) : [])} />{tr("All")}</label><label className="checkbox-row" title={tr("Include referenced prerequisite steps and flows. Otherwise remove references outside the exported configuration.")}><input type="checkbox" disabled={busy} checked={dependencies} onChange={e => setDependencies(e.target.checked)} />{tr("Prerequisites included")}</label>
    {format !== 'json' && <label className="checkbox-row" title={desktop.isNative() ? tr("Read local script files from configured paths and include them in the export. Otherwise retain their paths. Remote scripts execute on the server.") : tr("Browsers cannot read local paths from configuration. Export in the desktop app. Original script paths are retained for now.")}><input type="checkbox" checked={includeFiles} disabled={busy || !desktop.isNative()} onChange={e => setIncludeFiles(e.target.checked)} />{tr("Include local script files")}</label>}
  </div><div className="exchange-selection">{choices.map(choice => <label key={choice.id} className="checkbox-row"><input type="checkbox" disabled={busy} checked={ids.includes(choice.id)} onChange={e => setSelected(old => e.target.checked ? [...old, choice.id] : old.filter(id => id !== choice.id))} />{choice.name}</label>)}</div>
    {config.pack?.omitted_dependencies.length ? <span className="muted" title={tr("Unselected external dependencies were removed from the export.")}>{tr("Remove external dependencies [")}{config.pack.omitted_dependencies.length}]</span> : null}
    {bundle && <div className="exchange-file-toolbar"><Select disabled={busy} aria-label={tr("Preview exported file")} value={preview?.path ?? ''} onChange={e => setPreviewPath(e.target.value)}>{bundle.files.map(file => <option key={file.path} value={file.path}>{file.path}</option>)}</Select><small className="muted">{bundle.flowCount} {tr("Flows /")}{bundle.files.length} {tr("File")}</small></div>}
    <pre className="exchange-preview" aria-label={tr("Export preview")}>{format === 'json' ? config.pack ? JSON.stringify(config.pack, null, 2) : '' : generating ? tr("Reading script…") : preview?.content ?? ''}</pre>
    {waitingLong && <div className="export-waiting-status" role="status"><Icon name="folder" size={15} /><span title={tr("The system Save dialog may be behind another window. Switch windows to find it, or cancel the export.")}>{tr("Waiting for system Save dialog")}</span><button className="text-button" onClick={() => { if (stageRef.current === "selecting") saveController.current?.abort(); }}>{tr("Stop waiting")}</button></div>}{problem && <div className="notice notice-error" role="alert">{problem}</div>}
  </div><div className="modal-footer"><span className="muted ellipsis" title={output?.artifact?.filename}>{format === 'json' ? '' : output?.artifact?.filename}</span><button className="button" disabled={busy && saveStage === "writing"} title={busy && saveStage === "writing" ? tr("Writing the selected file") : undefined} onClick={requestClose}>{busy ? tr("Cancel export") : tr("Cancel")}</button><button className="button primary" disabled={busy || generating || !config.pack || (format !== 'json' && !output?.artifact) || Boolean(config.error || scriptError || output?.error)} onClick={() => void save()}><Icon name="export" size={15} />{busy ? saveStage === 'selecting' ? tr("Waiting for save location…") : tr("Writing…") : tr("Choose location and export")}</button></div></Modal>;
}
