import { BrandIcon } from '../components/BrandIcon';
import { t as tr } from "../i18n";
import { sortDragProps, moveToTarget } from '../utils/drag-order';
import {Select} from '../components/Select';
import {readCache, writeCache} from '../utils/cache';
import {useLayoutEffect, useState, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useWorkspace} from '../stores/WorkspaceStore';
import {Icon, type IconName} from '../components/Icon';
import {Modal} from '../components/Modal';
import {Field} from '../components/Fields';
import {useFeedback} from '../components/Feedback';
import {api} from '../api/client';
import {errorText} from '../utils/format';
import type {RunSelection, WorkFlow} from '../types';
import {requestExchange} from '../utils/exchange';
import {ExecutionTargets} from '../features/servers/ExecutionTargets';
import type {Page} from '../app/navigation';
import {usePlugins} from '../plugins/PluginProvider';
import {PluginTools} from '../plugins/PluginTools';
import {duplicateFlow} from '../utils/ui-model';



export function HeaderSlot({children, context = false}: { children: ReactNode; context?: boolean }) {
    const {page} = useWorkspace();
    const [target, setTarget] = useState<HTMLElement | null>(null);
    useLayoutEffect(() => {
        setTarget(document.getElementById(context ? 'header-context' : 'header-tools'));
    }, [context, page]);
    return target ? createPortal(children, target) : null;
}

export function AppShell({children, onNew, onSave, onRun, onExecute, onExport, onImport, onReload, preparing}: {
    children: ReactNode;
    onNew: () => void;
    onSave: () => void;
    onRun: () => void;
    onExecute: (selection: RunSelection) => void;
    onExport: () => void;
    onImport: () => void;
    onReload: () => void;
    preparing: boolean;
}) {
const navigation: { page: Page; label: string; icon: IconName }[] = [
    {page: 'projects', label: tr("Projects and flows"), icon: 'projects'}, {page: 'servers', label: tr("Servers"), icon: 'server'},
    {page: 'run', label: tr("Run"), icon: 'play'}, {
        page: 'history',
        label: tr("Run history"),
        icon: 'history'
    }, {page: 'templates', label: tr("Templates"), icon: 'template'}, {page: 'plugins', label: tr("Extensions"), icon: 'plugin'},
];

    const store = useWorkspace();
    const plugins = usePlugins();
    const {toast, confirm} = useFeedback();
    const [query, setQuery] = useState('');
    const [fileMenu, setFileMenu] = useState(false);
    const [collapsed, setCollapsed] = useState(() => readCache('devtoolspace.sidebar.collapsed') === 'true');
    const [editingFlow, setEditingFlow] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const flow = store.project?.flows.find(f => f.flow_id === editingFlow);
    const editFlow = (edit: (f: WorkFlow) => void) => {
        if (store.project && flow) store.updateProject(store.project.project_id, p => {
            const f = p.flows.find(f => f.flow_id === flow.flow_id);
            if (f) edit(f);
        });
    };
    const title = store.page === 'projects' ? store.project?.name ?? tr("Project overview") : store.page === 'settings' ? tr("Settings") : store.page === 'info' ? tr("About") : navigation.find(n => n.page === store.page)?.label ?? 'DevToolSpace';
    const matching=store.workspace!.projects.filter(p=>`${p.name} ${p.project_group??''} ${p.flows.map(f=>f.name).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
    const groupNames=[...new Set([...(store.workspace!.settings.project_groups??[]),...matching.map(p=>p.project_group??'')])];
    const grouped=[{key:'favorites',name:'收藏',protected:false,projects:matching.filter(p=>p.favorite)},...groupNames.map(name=>({key:'group:'+name,name:name||tr("Uncategorized"),protected:false,projects:matching.filter(p=>!p.favorite&&(p.project_group??'')===name)}))].filter(g=>g.projects.length);
    const toggleSidebar = () => {
        const next = !collapsed;
        setCollapsed(next);
        writeCache('devtoolspace.sidebar.collapsed', String(next));
    };

    function moveFlow(projectId: string, flowId: string, delta: number) {
        store.updateProject(projectId, project => {
            const index = project.flows.findIndex(flow => flow.flow_id === flowId), target = index + delta;
            if (index < 0 || target < 0 || target >= project.flows.length) return;
            [project.flows[index], project.flows[target]] = [project.flows[target], project.flows[index]];
        });
    }
    async function addFlow() {
        if (!store.project || creating) return;
        setCreating(true);
        try {
            let n = store.project.flows.length + 1;
            while (store.project.flows.some(f => f.name === tr("New flow {0}",[n]))) n++;
            const f = await api.createFlow(tr("New flow {0}",[n]));
            store.updateProject(store.project.project_id, p => {
                p.flows.push(f);
            });
            store.selectProject(store.project.project_id, f.flow_id);
        } catch (e) {
            toast(errorText(e), true);
        } finally {
            setCreating(false);
        }
    }
    function copyFlow() {
        if (!store.project || !flow) return;
        let copiedId = '';
        store.updateProject(store.project.project_id, project => { copiedId = duplicateFlow(project, flow.flow_id).flow_id; });
        store.selectProject(store.project.project_id, copiedId);
        setEditingFlow(null);
    }

    return <div
        className={`app-shell with-plugin-tools page-${store.page} ${store.page === 'projects' ? 'with-sidebar' : ''} ${collapsed ? 'sidebar-collapsed' : ''} ${plugins.active ? 'plugin-panel-open' : ''}`}>
        <aside className="nav-rail" aria-label={tr("Main navigation")}>
            <button className="brand-mark" title={tr("Project overview")} aria-label={tr("Project overview")}
                    onClick={() => store.selectProject(null)}><BrandIcon/>
            </button>
            <div className="rail-navigation">{navigation.map(item => <button key={item.page}
                                                                             className={`rail-button ${store.page === item.page ? 'active' : ''}`}
                                                                             aria-label={tr(item.label)} title={tr(item.label)}
                                                                             aria-current={store.page === item.page ? 'page' : undefined}
                                                                             onClick={() => store.setPage(item.page)}>
                <Icon name={item.icon} size={20}/>{item.page === 'run' && store.running &&
                <i className="nav-notification"/>}</button>)}</div>
            <div className="rail-bottom">{([{page: 'settings', label: tr("Settings"), icon: 'settings'}, {
                page: 'info',
                label: tr("About"),
                icon: 'info'
            }] as const).map(item => <button key={item.page}
                                             className={`rail-button ${store.page === item.page ? 'active' : ''}`}
                                             title={tr(item.label)} aria-label={tr(item.label)}
                                             onClick={() => store.setPage(item.page)}><Icon name={item.icon} size={20}/>
            </button>)}</div>
        </aside>
        <div className="topbar">
            <div className="file-menu-wrapper">
                <button aria-expanded={fileMenu} className="menubar-button"
                        onClick={() => setFileMenu(!fileMenu)}>{tr("File")}</button>
                {fileMenu && <>
                    <button className="menu-dismiss" aria-label={tr("Close File menu")} onClick={() => setFileMenu(false)}/>
                    <div className="action-menu file-menu">{[{
                        label: tr("New project"),
                        icon: 'plus',
                        action: onNew
                    }, {label: tr("Export workspace"), icon: 'export', action: onExport}, {
                        label: tr("Import workspace"),
                        icon: 'import',
                        action: onImport
                    }, {
                        label: tr("Export projects…"),
                        icon: 'export',
                        action: () => requestExchange({
                            direction: 'export',
                            kind: 'project',
                            projectId: store.projectId ?? undefined
                        })
                    }, {
                        label: tr("Import projects…"),
                        icon: 'import',
                        action: () => requestExchange({direction: 'import', kind: 'project'})
                    }, ...(store.project ? [{
                        label: tr("Export flows…"),
                        icon: 'export',
                        action: () => requestExchange({
                            direction: 'export',
                            kind: 'flow',
                            projectId: store.project!.project_id,
                            flowId: store.flow?.flow_id
                        })
                    }, {
                        label: tr("Import flows…"),
                        icon: 'import',
                        action: () => requestExchange({
                            direction: 'import',
                            kind: 'flow',
                            projectId: store.project!.project_id
                        })
                    }] : []), {label: tr("Reload"), icon: 'refresh', action: onReload}].map(item => <button
                        key={tr(item.label)} onClick={() => {
                        setFileMenu(false);
                        item.action();
                    }}><Icon name={item.icon as IconName} size={15}/>{tr(item.label)}</button>)}</div>
                </>}</div>
            <button className="menubar-button" onClick={() => store.setPage('info')}>{tr("About")}</button>
            {/*<span className="app-name">DevToolSpace</span>*/}
        </div>
        {store.page === 'projects' && <aside className="project-sidebar">{!collapsed && <>
            <div className="sidebar-heading"><h2>{tr("Projects and flows")}</h2>
                <button className="icon-button" title={tr("New project")} aria-label={tr("New project")} onClick={onNew}><Icon name="plus"
                                                                                                             size={17}/>
                </button>
                <button className="icon-button" title={tr("Collapse project sidebar")} aria-label={tr("Collapse project sidebar")} onClick={toggleSidebar}><Icon
                    name="collapse" size={17}/></button>
            </div>
            <div className="sidebar-search search-input"><Icon name="search" size={15}/><input placeholder={tr("Search")}
                                                                                               aria-label={tr("Search projects or flows")}
                                                                                               value={query}
                                                                                               onChange={event => setQuery(event.target.value)}/>
            </div>
            <button className={`all-projects ${!store.projectId ? 'active' : ''}`}
                    onClick={() => store.selectProject(null)}><Icon name="template"
                                                                    size={16}/>{tr("Project overview")}<span>{store.workspace!.projects.length}</span>
            </button>
            <div className="project-tree">{grouped.map(group => <section key={group.key}>
                <div className="environment-heading"><span
                    className={`environment-dot ${group.protected ? 'protected-dot' : ''}`}/>{group.name}{group.protected &&
                    <Icon name="lock" size={11}/>}</div>
                {group.projects.map(project => <div key={project.project_id} {...sortDragProps(`sidebar-project:${group.key}`,project.project_id,(a,b)=>store.update(w=>moveToTarget(w.projects,a,b,p=>p.project_id)))}>
                    <button
                        className={`project-tree-button ${project.project_id === store.projectId ? 'selected' : ''}`}
                        title={[project.environment,project.description].filter(Boolean).join(" · ")}
                        onClick={() => store.selectProject(project.project_id)}><Icon name="chevron" size={12}
                                                                                      className={project.project_id === store.projectId ? 'expanded-chevron' : ''}/><Icon
                        name={project.favorite?"star":"folder"} size={15} className={project.favorite?"favorite-star":""} fill={project.favorite?"currentColor":"none"}/><strong>{project.name}</strong></button>
                    {project.project_id === store.projectId &&
                        <div className="flow-tree">{project.flows.map((f, index) => <div key={f.flow_id} {...sortDragProps(`flow:${project.project_id}`,f.flow_id,(a,b)=>store.updateProject(project.project_id,p=>moveToTarget(p.flows,a,b,f=>f.flow_id)))}
                                                                                className={`flow-tree-row ${f.flow_id === store.flow?.flow_id ? 'active' : ''} ${!f.enable ? 'disabled-flow' : ''}`}>
                            <button className="flow-tree-select"
                                    onClick={() => store.selectProject(project.project_id, f.flow_id)} title={f.name}>
                                <Icon name="link" size={13}/><span>{f.name}</span></button>
                            <button className={`toggle ${f.enable ? 'on' : ''}`} role="switch" aria-checked={f.enable}
                                    title={f.enable ? tr("Disable flow") : tr("Enable flow")}
                                    aria-label={tr("{0} flow {1}",[f.enable ? '停用' : '启用',f.name])}
                                    onClick={() => store.updateProject(project.project_id, p => {
                                        p.flows.find(flow => flow.flow_id === f.flow_id)!.enable = !f.enable;
                                    })}><i/></button>
                            <button className="icon-button tree-action" title={tr("Run this flow (including prerequisites)")}
                                    aria-label={tr("Run flow {0}",[f.name])} disabled={!f.enable || preparing}
                                    onClick={() => onExecute({
                                        kind: 'flows',
                                        projectId: project.project_id,
                                        flowIds: [f.flow_id],
                                        includeDependencies: true
                                    })}><Icon name="play" size={13}/></button>
                            <div className="flow-order-actions">
                                <button className="icon-button" title={tr("Move flow up")} aria-label={tr("Move flow {0} up",[f.name])} disabled={index === 0} onClick={() => moveFlow(project.project_id, f.flow_id, -1)}><Icon name="up" size={11}/></button>
                                <button className="icon-button" title={tr("Move flow down")} aria-label={tr("Move flow {0} down",[f.name])} disabled={index === project.flows.length - 1} onClick={() => moveFlow(project.project_id, f.flow_id, 1)}><Icon name="down" size={11}/></button>
                            </div>
                            <button className="icon-button tree-action" title={tr("Flow settings")}
                                    aria-label={tr("Settings for flow {0}",[f.name])} onClick={() => setEditingFlow(f.flow_id)}><Icon
                                name="more" size={15}/></button>
                        </div>)}
                            <button className="tree-new-flow" disabled={creating} onClick={() => void addFlow()}><Icon
                                name="plus" size={13}/>{tr("New flow")}</button>
                        </div>}</div>)}</section>)}{grouped.length === 0 &&
                <span className="muted sidebar-no-results">{tr("No projects match")}</span>}</div>
        </>}{collapsed && <button className="icon-button expand-sidebar" title={tr("Expand project sidebar")} aria-label={tr("Expand project sidebar")}
                                  onClick={toggleSidebar}><Icon name="expand" size={18}/></button>}</aside>}
        <main className="main-workspace">
            <header className="workspace-header"><h1 title={title}>{title}{store.dirty &&
                <span className="unsaved-title-dot" title={tr("Unsaved changes")}/>}</h1>
                <div id="header-context" className="header-context"/>
                {store.page === 'projects' && store.project &&
                    <Select className="environment-select" aria-label={tr("Current project environment")} value={store.project.environment}
                            onChange={event => store.updateProject(store.project!.project_id, p => {
                                p.environment = event.target.value;
                                p.ssh_bindings.forEach(b => {
                                    b.env_name = p.environment;
                                });
                            })}>{store.workspace!.settings.environments.map(env => <option
                        key={env.name}>{env.name}</option>)}</Select>}
                <div className="workspace-header-actions">
                    <div id="header-tools" className="button-row"/>
                    <button className="button" disabled={!store.dirty || store.saving} onClick={onSave}
                            title={store.saving ? tr("Saving; please wait") : !store.dirty ? tr("No unsaved changes") : tr("Review and save changes (Ctrl+S)")}>
                        <Icon name="save" size={15}/>{store.saving ? tr("Saving changes…") : tr("Save")}</button>
                    {store.page === 'projects' && store.project && <div className="split-button">
                        <button className="button primary" disabled={preparing || store.saving}
                                onClick={() => onExecute({kind: 'projects', projectIds: [store.project!.project_id]})}
                                title={tr("Run all enabled flows in the project")}><Icon name="play" size={14}/>{tr("Run all")}</button>
                        <button className="button primary" title={tr("Select multiple flows to run")} aria-label={tr("Select flows to run")}
                                disabled={preparing} onClick={onRun}><Icon name="down" size={14}/>
                        </button>
                    </div>}</div>
            </header>
            {children}</main>
        <PluginTools/>
        {flow && <Modal title={tr("Flow settings")} onClose={() => setEditingFlow(null)}>
            <div className="modal-body"><Field label={tr("Name")}><input aria-label={tr("Flow name")} maxLength={64}
                                                                   value={flow.name} onChange={e => editFlow(f => {
                f.name = e.target.value;
            })}/></Field><ExecutionTargets project={store.project!} flow value={flow.targets}
                                           inherited={store.project!.ssh_bindings.map(b => b.binding_id)}
                                           onChange={value => editFlow(f => {
                                               f.targets = value;
                                               if (value.mode === 'selected') f.steps.forEach(s => {
                                                   if (s.targets?.mode === 'selected') {
                                                       s.targets.bindingIds = s.targets.bindingIds.filter(id => value.bindingIds.includes(id));
                                                       if (!s.targets.bindingIds.length) s.targets = {mode: 'inherit'};
                                                   }
                                               });
                                           })}/><Field label={tr("Prerequisite flows")}
                                                       hint={tr("Prerequisite flows run first. Cycles are rejected during preview.")}>
                <div
                    className="dependency-options">{store.workspace!.projects.flatMap(p => p.flows.filter(f => f.flow_id !== flow.flow_id).map(f =>
                    <label key={f.flow_id} className="checkbox-row"><input type="checkbox"
                                                                           checked={flow.depends_on.includes(f.flow_id)}
                                                                           onChange={e => editFlow(current => {
                                                                               current.depends_on = e.target.checked ? [...current.depends_on, f.flow_id] : current.depends_on.filter(id => id !== f.flow_id);
                                                                           })}/>{p.name} / {f.name}</label>))}</div>
            </Field></div>
            <div className="modal-footer">
                <button className="button" onClick={copyFlow}><Icon name="copy" size={15}/>{tr("Copy flow")}</button>
                <button className="button danger-text" disabled={store.running} onClick={async () => {
                    if (await confirm({
                        title: tr("Delete flow “{0}”?",[flow.name]),
                        description: tr("Delete its steps and dependency references, keeping run history."),
                        label: tr("Delete flow"),
                        danger: true
                    })) {
                        store.removeFlow(flow.flow_id);
                        setEditingFlow(null);
                    }
                }}><Icon name="trash" size={15}/>{tr("Delete flow")}</button>
                <button className="button" onClick={() => {
                    setEditingFlow(null);
                    requestExchange({
                        direction: 'export',
                        kind: 'flow',
                        projectId: store.project!.project_id,
                        flowId: flow.flow_id
                    });
                }}><Icon name="export" size={15}/>{tr("Export flow")}</button>
                <button className="button" onClick={() => {
                    setEditingFlow(null);
                    requestExchange({direction: 'import', kind: 'flow', projectId: store.project!.project_id});
                }}><Icon name="import" size={15}/>{tr("Import flow")}</button>
                <button className="button primary" onClick={() => setEditingFlow(null)}>{tr("Done")}</button>
            </div>
        </Modal>}
    </div>;
}
