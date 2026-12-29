import { BrandIcon } from './components/BrandIcon';
import { t as tr } from "./i18n";
import {useEffect, useRef, useState} from 'react';
import {AppProviders} from './app/AppProviders';
import {AppShell} from './layouts/AppShell';
import {useWorkspace} from './stores/WorkspaceStore';
import {useFeedback} from './components/Feedback';
import {Icon} from './components/Icon';
import {Modal} from './components/Modal';
import {ProjectsPage} from './pages/ProjectsPage';
import {ServersPage} from './pages/ServersPage';
import {RunPage} from './pages/RunPage';
import {HistoryPage} from './pages/HistoryPage';
import {TemplatesPage} from './pages/TemplatesPage';
import {SettingsPage} from './pages/SettingsPage';
import {GettingStarted} from './features/onboarding/GettingStarted';
import {useOnboarding} from './features/onboarding/useOnboarding';
import {PluginsPage} from './pages/PluginsPage';
import {InfoPage} from './pages/InfoPage';
import {PluginProvider} from './plugins/PluginProvider';
import {PluginWindowApp, pluginWindowSession} from './plugins/PluginWindowApp';
import {NewProjectDialog} from './features/projects/NewProjectDialog';
import {ImportWorkspaceDialog} from './features/projects/ImportWorkspaceDialog';
import {ExchangeDialog} from './features/projects/ExchangeDialog';
import type {ExchangeRequest} from './utils/exchange';
import {SaveChangesDialog} from './features/projects/SaveChangesDialog';
import {workspaceTitle} from './utils/workspace-changes';
import {RunPreviewDialog} from './features/runs/RunPreviewDialog';
import {RunSelectionDialog} from './features/runs/RunSelectionDialog';
import {useCloseGuard} from './hooks/useCloseGuard';
import {useTheme} from './hooks/useTheme';
import {api} from './api/client';
import {desktop} from './api/desktop';
import {afterWindowLayout} from './utils/window-ready';
import {errorText} from './utils/format';
import {suppressDefaultContextMenu} from './utils/context-menu';
import type {ExecutionPlan, RunPreview, RunSelection} from './types';
import { useLanguageStartup, useLanguage } from './i18n';
import './styles/tokens.css';
import './styles/global.css';
import './styles/workspace.css';
import './styles/simulator.css';
import './styles/plugins.css';

function WorkspaceApp() {
    const { selected: language } = useLanguage();
    const store = useWorkspace();
    const {toast, confirm} = useFeedback();
    const close = useCloseGuard();
    const guide = useOnboarding(!store.loading && Boolean(store.workspace) && !close.closed, store.running);
    const [newProject, setNewProject] = useState<string | null>(null);
    const [preview, setPreview] = useState<RunPreview | null>(null);
    const [preparing, setPreparing] = useState(false);
    const [importing, setImporting] = useState(false);
    const [selectingFlows, setSelectingFlows] = useState(false);
    const [exchange, setExchange] = useState<ExchangeRequest | null>(null);
    useEffect(() => {
        const open = (event: Event) => setExchange((event as CustomEvent<ExchangeRequest>).detail);
        window.addEventListener('devtoolspace-exchange', open);
        return () => window.removeEventListener('devtoolspace-exchange', open);
    }, []);
    const [savingChanges, setSavingChanges] = useState<'normal' | 'close' | null>(null);
    const save = async () => {
        if (store.changes.length > 1) {
            setSavingChanges('normal');
            return;
        }
        try {
            await store.save();
        } catch (error) {
            toast(errorText(error), true);
        }
    };
    useEffect(() => {
        void desktop.setTitle(workspaceTitle(store.changes, tr)).catch(error => toast(errorText(error), true));
    }, [store.changes, toast, language]);
    const saveRef = useRef(save);
    saveRef.current = save;
    useEffect(() => {
        let disposed = false;
        let cancelReveal: (() => void) | undefined;
        const reveal = () => {
            if (disposed) return;
            cancelReveal = afterWindowLayout(() => {
                void desktop.showWindow().catch(error => toast(errorText(error), true));
            });
        };
        // The themed loading page is also valid rendered content. Slow native
        // bootstrap must not keep the entire application hidden indefinitely.
        const loadingTimer = store.loading ? setTimeout(reveal, 2000) : undefined;
        if (!store.loading) reveal();
        return () => {
            disposed = true;
            clearTimeout(loadingTimer);
            cancelReveal?.();
        };
    }, [store.loading, toast]);
    useEffect(() => {
        const failed = (event: Event) => toast((event as CustomEvent<string>).detail, true);
        window.addEventListener('desktop-storage-error', failed);
        return () => window.removeEventListener('desktop-storage-error', failed);
    }, [toast]);
    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                event.preventDefault();
                if (!document.querySelector('dialog[open]')) void saveRef.current();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    async function prepare(selection: string[] | RunSelection) {
        if (preparing) return;
        setPreparing(true);
        try {
            setPreview(await store.prepareRun(selection));
        } catch (error) {
            toast(errorText(error), true);
        } finally {
            setPreparing(false);
        }
    }

    async function replay(plan: ExecutionPlan) {
        if (preparing) return;
        setPreparing(true);
        try {
            setPreview(await api.previewSnapshot(plan));
        } catch (error) {
            toast(errorText(error), true);
        } finally {
            setPreparing(false);
        }
    }

    async function exportWorkspace() {
        if (!store.workspace) return;
        try {
            const result = await api.saveText(JSON.stringify(store.workspace, null, 2), 'devtoolspace-workspace.json');
            if (result) toast(tr("Workspace configuration exported"));
        } catch (error) {
            toast(errorText(error), true);
        }
    }

    function requestImport() {
        setImporting(true);
    }

    async function reload() {
        if (store.dirty && !await confirm({
            title: tr("Reload workspace?"),
            description: tr("Unsaved edits will be discarded. You can export the current draft first."),
            label: tr("Discard edits and reload")
        })) return;
        try {
            await store.reload();
        } catch (error) {
            toast(errorText(error), true);
        }
    }

    if (close.closed) return <div className="startup-screen"><span className="brand-mark"><BrandIcon/></span><h1>{tr("Window closed")}</h1>
        <button className="button primary" disabled={close.busy}
                onClick={() => void close.reopen().catch(error => toast(errorText(error), true))}>{close.busy ? tr("Reopening…") : tr("Reopen workspace")}</button>
    </div>;
    if (!store.workspace) return <div className="startup-screen"><span className="brand-mark"><BrandIcon/></span>
        <h1>DevToolSpace</h1>{store.loadError ? <>
            <div role="alert" className="notice notice-error"><Icon name="warning"/><span>{store.loadError}</span></div>
            <button className="button" disabled={store.loading}
                    onClick={() => void store.load()}>{store.loading ? tr("Loading…") : tr("Reload")}</button>
        </> : <p className="loading-copy"><span className="loading-spinner"/>{tr("Opening workspace…")}</p>}</div>;
    return <PluginProvider><AppShell onNew={() => setNewProject('blank')} onSave={() => void save()}
                       onRun={() => setSelectingFlows(true)} onExecute={selection => void prepare(selection)}
                       onExport={() => void exportWorkspace()} onImport={requestImport} onReload={() => void reload()}
                       preparing={preparing}>
        {store.page === 'projects' &&
            <ProjectsPage onNew={() => setNewProject('blank')} onRun={selection => void prepare(selection)}
                          onSelectFlows={() => setSelectingFlows(true)} preparing={preparing}/>}
        {store.page === 'servers' && <ServersPage/>}{store.page === 'run' &&
        <RunPage onRerun={plan => void replay(plan)} preparing={preparing}/>}{store.page === 'history' &&
        <HistoryPage onRerun={plan => void replay(plan)} preparing={preparing}/>}
        {store.page === 'templates' && <TemplatesPage onUse={setNewProject}/>}{store.page === 'settings' &&
        <SettingsPage onGuide={guide.start} onExport={() => void exportWorkspace()} onImport={requestImport} onReload={() => void reload()}/>}
        {store.page === 'plugins' && <PluginsPage/>}
        {store.page === 'info' && <InfoPage/>}
    </AppShell>
        {guide.open && <GettingStarted onClose={guide.close} onProjects={() => store.selectProject(null)}/>}
        {newProject !== null && <NewProjectDialog template={newProject} onClose={() => setNewProject(null)}/>}
        {preview && <RunPreviewDialog preview={preview} onClose={() => setPreview(null)}/>}
        {selectingFlows && store.project &&
            <RunSelectionDialog project={store.project} onClose={() => setSelectingFlows(false)}
                                onRun={selection => void prepare(selection)}/>}
        {exchange && <ExchangeDialog request={exchange} onClose={() => setExchange(null)}/>}{importing &&
            <ImportWorkspaceDialog onClose={() => setImporting(false)}/>}
        {savingChanges && <SaveChangesDialog onClose={() => setSavingChanges(null)}
                                             afterSave={savingChanges === 'close' ? async () => {
                                                 if (!store.hasUnsaved()) await close.close(); else toast(tr("Other unsaved changes remain in the editor"));
                                             } : undefined}/>}
        {close.requested && <Modal title={tr("Save changes before closing?")} onClose={close.dismiss}>
            <div className="modal-body"><p>{tr("There are unsaved workspace edits.")}</p></div>
            <div className="modal-footer">
                <button className="button" disabled={close.busy || store.saving} onClick={close.dismiss}>{tr("Keep editing")}</button>
                <button className="button danger-text" disabled={close.busy || store.saving}
                        onClick={() => void close.discardAndClose().catch(error => toast(errorText(error), true))}>{tr("Exit without saving")}</button>
                <button className="button primary" disabled={close.busy || store.saving} onClick={async () => {
                    try {
                        if (store.changes.length > 1) {
                            close.dismiss();
                            setSavingChanges('close');
                        } else {
                            await store.save();
                            if (!store.hasUnsaved()) await close.close();
                        }
                    } catch (error) {
                        toast(errorText(error), true);
                    }
                }}>{store.saving ? tr("Saving…") : close.busy ? tr("Closing…") : tr("Save and close")}</button>
            </div>
        </Modal>}
    </PluginProvider>;
}

export default function App() {
    useLanguageStartup();
    useTheme();
    useEffect(() => suppressDefaultContextMenu(window), []);
    const session = pluginWindowSession();
    return session ? <PluginWindowApp sessionId={session}/> : <AppProviders><WorkspaceApp/></AppProviders>;
}
