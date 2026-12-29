import { t as tr } from "../i18n";
import {useWorkspace} from '../stores/WorkspaceStore';
import {RunPanel} from '../features/runs/RunPanel';
import {EmptyState} from '../components/Fields';
import type {ExecutionPlan} from '../types';
import {Icon} from '../components/Icon';
import {StateBadge} from '../components/StateBadge';

export function RunPage({onRerun, preparing}: { onRerun: (plan: ExecutionPlan) => void; preparing: boolean }) {
    const {runs, activeTab, setActiveTab, closeRun, setPage} = useWorkspace();
    return <div className="page-content run-page">{runs.length ? <>
        <div className="run-session-tabs" role="tablist" aria-label={tr("Independent run tabs")}>{runs.map((run, index) => {
            const key = run.tabId ?? run.runId;
            const done = run.plan.order.filter(id => ['Success', 'Failed', 'Skipped', 'Cancelled'].includes(run.stepStates[id])).length;
            const progress = run.plan.order.length ? Math.round(done / run.plan.order.length * 100) : 0;
            return <div key={key} className={key === activeTab ? 'active' : ''}>
                <button role="tab" aria-selected={key === activeTab} aria-controls={`run-panel-${key}`}
                        onClick={() => setActiveTab(key)}
                        title={`${run.plan.projects.map(p => p.name).join('、')} · ${run.startedAt}`}>
                    <span>#{index + 1} {run.plan.projects.map(p => p.name).join('、')} [{progress}%]</span><StateBadge
                    state={run.state}/>{Object.values(run.prompts).some(p => p.waiting) && run.state === 'Running' &&
                    <i className="input-attention-dot"/>}</button>
                <button className="icon-button" aria-label={tr("Close run tab {0}",[index + 1])}
                        title={run.state === 'Running' ? tr("Cancel or wait for this run to finish first") : tr("Close tab; retain history")}
                        disabled={run.state === 'Running'} onClick={() => closeRun(key)}><Icon name="close" size={13}/>
                </button>
            </div>;
        })}</div>
        {runs.map(run => {
            const key = run.tabId ?? run.runId;
            return <div key={key} id={`run-panel-${key}`} role="tabpanel" className="run-tab-panel"
                        hidden={key !== activeTab}><RunPanel run={run} onRerun={onRerun} preparing={preparing}/></div>;
        })}
    </> : <EmptyState icon="play" title={tr("Ready for the next flow")}
                      description={tr("Configure a project, review the execution preview, then start. Live output appears here.")}>
        <button className="button primary" onClick={() => setPage('projects')}>{tr("Go to projects")}</button>
    </EmptyState>}</div>;
}
