import { createContext, useCallback, useContext, useEffect, useRef, useState, type Dispatch, type SetStateAction, type ReactNode } from 'react';
import { api } from '../api/client';
import { useFeedback } from '../components/Feedback';
import { createRunChannel } from '../events/run-events';
import type { Page } from '../app/navigation';
import type { Bootstrap, ExecutionPlan, HistorySummary, InputPrompt, LogEntry, RunEvent, RunHistory, RunPreview, RunSelection, TaskState, WorkProject, Workspace } from '../types';
import { errorText } from '../utils/format';
import { normalizeServers } from '../utils/ui-model';
import type { StoragePaths } from '../utils/storage-paths';
import { composeWorkspaceChanges, workspaceChanges, submittedWorkspaceMatches, type WorkspaceChange } from '../utils/workspace-changes';
import { previewId as newId } from '../utils/id';

export type RunView = { tabId?: string; runId: string; plan: ExecutionPlan; state: TaskState; stepStates: Record<string, TaskState>;
  taskStates: Record<string, TaskState>; reasons: Record<string, string>; logs: LogEntry[]; attempts: Record<string, number>; progress: Record<string, number>; prompts: Record<string, InputPrompt>; startedAt: string; finishedAt?: string };
export function historyView(history: RunHistory): RunView {
  return { runId: history.result.run_id, plan: history.plan, state: history.result.state, stepStates: history.result.steps,
    taskStates: Object.fromEntries(Object.values(history.result.tasks).map(t => [t.unit_id, t.unit_state])),
    reasons: history.result.step_reasons, logs: history.logs, attempts: Object.fromEntries(Object.values(history.result.tasks).map(t => [t.unit_id, t.result?.attempts ?? 0])),
    progress: history.ui?.progress ?? {}, prompts: history.result.state === 'Running' ? history.ui?.prompts ?? {} : {}, startedAt: history.result.started_at, finishedAt: history.result.state === 'Running' ? undefined : history.result.finished_at };
}
function appendLogs(current: LogEntry[], incoming: LogEntry[]) {
  const logs = [...current, ...incoming].slice(-1500); let count = logs.reduce((sum, log) => sum + log.text.length, 0);
  while (count > 1_000_000 && logs.length > 1) count -= logs.shift()!.text.length;
  return logs;
}
function useWorkspaceState() {
  const { toast } = useFeedback();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const workspaceRef = useRef<Workspace | null>(null);
  const savedRef = useRef<Workspace | null>(null);
  const [changes, setChanges] = useState<WorkspaceChange[]>([]);
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const initialLoad = useRef<Promise<Bootstrap> | null>(null);
  const [dirty, setDirty] = useState(false); const dirtyRef = useRef(false);
  const savingPromise = useRef<Promise<Workspace> | null>(null);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState<Page>('projects');
  const [projectId, setProjectId] = useState<string | null>(null);
  const [flowId, setFlowIdState] = useState<string | null>(null);
  const [projectTab, setProjectTabState] = useState('flow');
  // Session-only navigation state; never included in workspace saves or dirty tracking.
  const pageMemory = useRef(new Map<string, unknown>());
  function setFlowId(id: string | null) { if (projectId) pageMemory.current.set(`project:${projectId}:flow`, id); setFlowIdState(id); }
  function setProjectTab(tab: string) { if (projectId) pageMemory.current.set(`project:${projectId}:tab`, tab); setProjectTabState(tab); }
  const [requestedStep,setRequestedStep]=useState('');
  function focusStep(projectId:string,flowId:string,stepId:string){pageMemory.current.set(`workflow:${projectId}:${flowId}:selected`,stepId);selectProject(projectId,flowId);setRequestedStep(stepId);}
  const [histories, setHistories] = useState<HistorySummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [runs, setRuns] = useState<RunView[]>([]);
  const [activeTab, setActiveTab] = useState('');
  const [recoveringRuns, setRecoveringRuns] = useState<string[]>([]);
  const pendingLogs = useRef(new Map<string, LogEntry[]>());
  const run = runs.find(r => (r.tabId ?? r.runId) === activeTab) ?? runs[runs.length - 1] ?? null;
  function updateRun(key: string, edit: (run: RunView) => RunView) { setRuns(old => old.map(r => (r.tabId ?? r.runId) === key ? edit(r) : r)); }
  const applyBootstrap = useCallback((data: Bootstrap) => {
    data = { ...data, workspace: normalizeServers(data.workspace) };
    workspaceRef.current = data.workspace; setWorkspace(data.workspace); setBoot(data); setHistories(data.histories);
    savedRef.current = structuredClone(data.workspace); setChanges([]);
    pageMemory.current.clear(); setProjectTabState('flow');
    setProjectId(data.workspace.projects[0]?.project_id ?? null); setFlowIdState(data.workspace.projects[0]?.flows[0]?.flow_id ?? null);
    const active = data.active_run_ids ?? (data.active_run_id ? [data.active_run_id] : []);
    setDirty(false); dirtyRef.current = false; setLoadError(''); setRecoveringRuns(active);
    if (active.length) { setActiveTab(active[0]); setPage('run'); }
    data.warnings.forEach(warning => toast(warning, true));
  }, [toast]);
  const load = useCallback(async () => { setLoading(true); setLoadError(''); try { applyBootstrap(await api.loadWorkspace()); } catch (error) { setLoadError(errorText(error)); } finally { setLoading(false); } }, [applyBootstrap]);
  useEffect(() => { let disposed = false; initialLoad.current ??= api.loadWorkspace(); initialLoad.current.then(data => { if (!disposed) applyBootstrap(data); }).catch(error => { if (!disposed) setLoadError(errorText(error)); }).finally(() => { if (!disposed) setLoading(false); }); return () => { disposed = true; }; }, [applyBootstrap]);
  const flushLogs = useCallback(() => {
    const incoming = new Map(pendingLogs.current); pendingLogs.current.clear();
    if (incoming.size) setRuns(old => old.map(r => { const logs = incoming.get(r.tabId ?? r.runId); return logs ? { ...r, logs: appendLogs(r.logs, logs) } : r; }));
  }, []);
  useEffect(() => { const timer = setInterval(flushLogs, 80); return () => clearInterval(timer); }, [flushLogs]);
  useEffect(() => {
    if (!recoveringRuns.length) return;
    let disposed = false; let inFlight = false;
    const poll = async () => {
      if (inFlight) return; inFlight = true;
      try { await Promise.all(recoveringRuns.map(async id => {
        try { const history = await api.history(id); if (disposed) return;
          setRuns(old => { const view = historyView(history); return old.some(r => r.runId === id) ? old.map(r => r.runId === id ? { ...view, tabId: r.tabId } : r) : [...old, view]; });
          if (history.result.state !== 'Running') { setRecoveringRuns(old => old.filter(key => key !== id)); void refreshHistories().catch(() => undefined); }
        } catch (error) { if (!disposed) { toast(errorText(error), true); setRecoveringRuns(old => old.filter(key => key !== id)); } }
      })); } finally { inFlight = false; }
    };
    void poll(); const timer = setInterval(() => void poll(), 500); return () => { disposed = true; clearInterval(timer); };
  }, [recoveringRuns, toast]);
  function update(edit: (draft: Workspace) => void) {
    if (!workspaceRef.current) return;
    const draft = structuredClone(workspaceRef.current); edit(draft); const next = normalizeServers(draft);
    workspaceRef.current = next; setWorkspace(next); const pending = workspaceChanges(savedRef.current!, next); setChanges(pending); dirtyRef.current = Boolean(pending.length); setDirty(dirtyRef.current);
  }
  function updateProject(id: string, edit: (project: WorkProject) => void) { update(draft => { const project = draft.projects.find(p => p.project_id === id); if (project) edit(project); }); }
  function selectProject(id: string | null, flow?: string) {
    setProjectId(id); const project = workspaceRef.current?.projects.find(p => p.project_id === id);
    const remembered = pageMemory.current.get(`project:${id}:flow`) as string | undefined;
    const next = flow ?? (project?.flows.some(f => f.flow_id === remembered) ? remembered! : project?.flows[0]?.flow_id ?? null);
    if (id) pageMemory.current.set(`project:${id}:flow`, next);
    setFlowIdState(next);
    const tab = flow ? 'flow' : pageMemory.current.get(`project:${id}:tab`) as string | undefined ?? 'flow';
    if (id) pageMemory.current.set(`project:${id}:tab`, tab);
    setProjectTabState(tab); setPage('projects');
  }
  async function save(keys?: string[]): Promise<Workspace> {
    if (savingPromise.current) return savingPromise.current;
    const snapshot = workspaceRef.current; if (!snapshot) throw new Error('工作区尚未加载');
    if (!dirtyRef.current) return snapshot;
    const chosen = keys ?? workspaceChanges(savedRef.current!, snapshot).map(c => c.key);
    if (!chosen.length) return snapshot;
    const previousSaved = savedRef.current!;
    const candidate = composeWorkspaceChanges(previousSaved, snapshot, chosen); setSaving(true);
    const promise = api.saveWorkspace(candidate).then(rawSaved => {
      const saved=normalizeServers(rawSaved);
      const expected = { ...candidate, revision: saved.revision };
      if (!submittedWorkspaceMatches(expected, saved)) throw new Error('保存返回的数据与提交内容不一致, 已保留草稿, 请重新加载核对后重试. ');
      const currentDraft = workspaceRef.current!;
      const unselected = workspaceChanges(previousSaved, snapshot).filter(c=>!chosen.includes(c.key)).map(c=>c.key);
      const editedDuringSave = workspaceChanges(snapshot, currentDraft).map(c=>c.key);
      const keep = [...new Set([...unselected,...editedDuringSave])];
      const current = keep.length ? composeWorkspaceChanges(saved, { ...currentDraft, revision:saved.revision }, keep) : structuredClone(saved);
      savedRef.current = structuredClone(saved);
      workspaceRef.current = current; setWorkspace(current);
      const pending = workspaceChanges(saved, current); setChanges(pending); dirtyRef.current = Boolean(pending.length); setDirty(dirtyRef.current);
      const selectedStillDirty = pending.filter(change => chosen.includes(change.key) && !editedDuringSave.includes(change.key));
      if (selectedStillDirty.length) throw new Error(`仍有 ${selectedStillDirty.length} 个所选更改未保存, 草稿已保留. `);
      toast(`已保存 ${chosen.length} 项更改${pending.length ? `, 另有 ${pending.length} 项待保存` : ''}`); return saved;
    }).finally(() => { setSaving(false); savingPromise.current = null; });
    savingPromise.current = promise; return promise;
  }
  async function reload() {
    const data = await api.reloadWorkspace(); applyBootstrap(data); toast('已重新加载保存的工作区');
  }
  async function restoreDemo(empty = false) {
    const data = await api.restoreDemo(empty); applyBootstrap(data); setRuns([]); pendingLogs.current.clear(); setPage('projects'); setProjectTab('flow');
  }
  async function refreshHistories() {
    setHistoryLoading(true);
    try { setHistories(await api.histories()); setHistoryError(''); } catch (error) { setHistoryError(errorText(error)); throw error; } finally { setHistoryLoading(false); }
  }
  function setAppPaths(paths: StoragePaths) { setBoot(old => old ? { ...old, app_paths: paths, data_dir: paths.configDir } : old); }
  async function clearLogs(removeHistory = false) { if (removeHistory) { await api.clearHistory(); setHistories([]); setRuns([]); } else { await api.clearLogs(); setRuns(old => old.map(r => ({ ...r, logs: [] }))); } }
  async function deleteHistory(id: string) { await api.deleteHistory(id); setHistories(old => old.filter(h => h.run_id !== id)); setRuns(old => old.filter(r => r.runId !== id)); }
  async function addProject(template: string, name: string) {
    if (workspaceRef.current?.projects.some(p => p.name.trim() === name.trim())) throw new Error('项目名称已存在');
    const project = await api.createProject(template, name.trim());
    if (!workspaceRef.current?.settings.environments.some(e => e.name === project.environment)) {
      project.environment = workspaceRef.current!.settings.environments[0].name;
      project.ssh_bindings.forEach(b => { b.env_name = project.environment; });
    }
    update(draft => { draft.projects.push(project); });
    setProjectId(project.project_id); setFlowId(project.flows[0]?.flow_id ?? null); setProjectTab('flow'); setPage('projects');
  }
  function removeProject(id: string) {
    update(draft => {
      const removed = draft.projects.find(p => p.project_id === id); if (!removed) return;
      const flows = new Set(removed.flows.map(f => f.flow_id)); const steps = new Set(removed.flows.flatMap(f => f.steps.map(s => s.step_id)));
      draft.projects = draft.projects.filter(p => p.project_id !== id);
      draft.projects.forEach(p => p.flows.forEach(f => { f.depends_on = f.depends_on.filter(d => !flows.has(d)); f.steps.forEach(s => { s.depends_on = s.depends_on.filter(d => !steps.has(d)); }); }));
    });
    if (projectId === id) selectProject(null);
  }
  function removeStep(id: string) {
    update(draft => draft.projects.forEach(p => p.flows.forEach(f => { f.steps = f.steps.filter(s => s.step_id !== id); f.groups = f.groups?.map(g => ({ ...g, step_ids: g.step_ids.filter(s => s !== id) })).filter(g => g.step_ids.length); f.steps.forEach(s => { s.depends_on = s.depends_on.filter(d => d !== id); }); })));
  }
  function removeFlow(id: string) {
    update(draft => {
      const steps = new Set(draft.projects.flatMap(p => p.flows.filter(f => f.flow_id === id).flatMap(f => f.steps.map(s => s.step_id))));
      draft.projects.forEach(p => { p.flows = p.flows.filter(f => f.flow_id !== id); p.flows.forEach(f => { f.depends_on = f.depends_on.filter(d => d !== id); f.steps.forEach(s => { s.depends_on = s.depends_on.filter(d => !steps.has(d)); }); }); });
    });
    setFlowId(workspaceRef.current?.projects.find(p => p.project_id === projectId)?.flows[0]?.flow_id ?? null);
  }
  async function prepareRun(selection: string[] | RunSelection): Promise<RunPreview> {
    if (!workspaceRef.current) throw new Error('工作区尚未加载');
    return api.previewDraft(workspaceRef.current, selection, dirtyRef.current);
  }
  function receiveEvent(key: string, event: RunEvent) {
    if (event.type === 'Log') { const entries = pendingLogs.current.get(key) ?? []; entries.push(event.data); pendingLogs.current.set(key, entries); return; }
    if (event.type === 'Error') { toast(event.data.message, true); return; }
    if (event.type === 'Finished') {
      flushLogs(); updateRun(key, old => ({ ...old, runId: event.data.run_id, state: event.data.state, finishedAt: new Date().toISOString() }));
      void refreshHistories().catch(() => toast('历史列表刷新失败, 请重试. ', true)); return;
    }
    updateRun(key, old => {
      if (event.type === 'StepState') return { ...old, stepStates: { ...old.stepStates, [event.data.step_id]: event.data.state }, reasons: { ...old.reasons, [event.data.step_id]: event.data.reason ?? '' } };
      if (event.type === 'TaskState') return { ...old, taskStates: { ...old.taskStates, [event.data.task_id]: event.data.state } };
      if (event.type === 'Progress') return { ...old, progress: { ...old.progress, [event.data.task_id]: event.data.percent } };
      if (event.type === 'Prompt') return { ...old, prompts: { ...old.prompts, [event.data.task_id]: event.data } };
      return { ...old, attempts: { ...old.attempts, [event.data.task_id]: event.data.attempt } };
    });
  }
  async function startRun(preview: RunPreview, confirmations: string[]) {
    const key = newId();
    setRuns(old => [...old, { tabId: key, runId: '', plan: preview.plan, state: 'Running', stepStates: Object.fromEntries(preview.plan.order.map(id => [id, 'Pending'])),
      taskStates: Object.fromEntries(Object.keys(preview.plan.units).map(id => [id, 'Pending'])), reasons: {}, logs: [], attempts: {}, progress: {}, prompts: {}, startedAt: new Date().toISOString() }]);
    setActiveTab(key); setPage('run');
    try { const id = await api.startRun(preview.preview_id, confirmations, createRunChannel(event => receiveEvent(key, event))); updateRun(key, old => ({ ...old, runId: id })); }
    catch (error) { setRuns(old => old.filter(r => r.tabId !== key)); pendingLogs.current.delete(key); throw error; }
  }
  function replaceDraft(next: Workspace) {
    update(draft => { const normalized = normalizeServers(next); draft.projects = normalized.projects; draft.settings = normalized.settings; draft.servers = normalized.servers; });
    selectProject(next.projects[0]?.project_id ?? null);
  }
  const project = workspace?.projects.find(p => p.project_id === projectId) ?? null;
  const flow = project?.flows.find(f => f.flow_id === flowId) ?? project?.flows[0] ?? null;
  return { workspace, boot, loadError, loading, load, reload, restoreDemo, dirty, changes, hasUnsaved: () => dirtyRef.current, saving, save, page, setPage, projectId, flowId, setFlowId, project, flow, setAppPaths, clearLogs,
    pageMemory, focusStep, requestedStep, selectProject, projectTab, setProjectTab, update, updateProject, addProject, removeProject, removeStep, removeFlow, prepareRun, startRun, replaceDraft, histories, historyLoading, historyError, refreshHistories, run,
    runs, activeTab: run?.tabId ?? run?.runId ?? activeTab, setActiveTab,
    closeRun: (key: string) => { setRuns(old => old.filter(r => (r.tabId ?? r.runId) !== key || r.state === 'Running')); pendingLogs.current.delete(key); },
    deleteHistory, running: runs.some(r => r.state === 'Running') || recoveringRuns.length > 0 };
}
type WorkspaceStore = ReturnType<typeof useWorkspaceState>;
const Context = createContext<WorkspaceStore | null>(null);
export function WorkspaceProvider({ children }: { children: ReactNode }) { return <Context.Provider value={useWorkspaceState()}>{children}</Context.Provider>; }
export function useWorkspace() { const store = useContext(Context); if (!store) throw new Error('Missing WorkspaceProvider'); return store; }
/** Restore page selections/filters across unmounts, keyed by project, flow or run as appropriate. */
export function usePageMemory<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const { pageMemory } = useWorkspace(); const [, refresh] = useState(0);
  if (!pageMemory.current.has(key)) pageMemory.current.set(key, typeof initial === 'function' ? (initial as () => T)() : initial);
  const value = pageMemory.current.get(key) as T;
  const setValue: Dispatch<SetStateAction<T>> = next => {
    const previous = pageMemory.current.get(key) as T;
    pageMemory.current.set(key, typeof next === 'function' ? (next as (old: T) => T)(previous) : next);
    refresh(n => n + 1);
  };
  return [value, setValue];
}
