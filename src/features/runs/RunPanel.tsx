import { t as tr } from "../../i18n";
import {useEffect, useRef, useState} from 'react';
import {api} from '../../api/client';
import {useFeedback} from '../../components/Feedback';
import {Icon} from '../../components/Icon';
import {StateBadge} from '../../components/StateBadge';
import {AnsiTerminal} from '../../components/AnsiTerminal';
import {ansiLogChunks, stripAnsi} from '../../utils/ansi';
import {STEP_ICON} from '../../constants/ui';
import {usePageMemory, type RunView} from '../../stores/WorkspaceStore';
import type {ExecutionPlan} from '../../types';
import {dateTime, duration, errorText} from '../../utils/format';
import {GROUP_HINT, GROUP_LABEL} from '../../utils/execution-groups';
import {completion, flowLogs, flowPages, settled, stepPercent} from '../../utils/run-view';

export function RunPanel({run, readOnly = false, onRerun, preparing = false}: {
    run: RunView;
    readOnly?: boolean;
    onRerun: (plan: ExecutionPlan) => void;
    preparing?: boolean
}) {
    const {toast, confirm} = useFeedback();
    const pages = flowPages(run.plan);
    const memoryKey = `run:${readOnly ? "history" : "live"}:${run.tabId ?? run.runId}`;
    const [flowId, setFlowId] = usePageMemory(`${memoryKey}:flowId`, pages[0]?.key);
    const page = pages.find(item => item.key === flowId) ?? pages[0];
    const [selectedId, setSelectedId] = usePageMemory(`${memoryKey}:selected:${page?.key}`, page?.ids[0]);
    const selected = page.ids.includes(selectedId) ? selectedId : page.ids[0];
    const [onlySelected, setOnlySelected] = usePageMemory(`${memoryKey}:onlySelected`, true);
    const [follow, setFollow] = usePageMemory(`${memoryKey}:follow`, true);
    const [followingStep, setFollowingStep] = usePageMemory(`${memoryKey}:followingStep`, !readOnly);
    const [inputs, setInputs] = usePageMemory<Record<string, string>>(`${memoryKey}:inputs`, {});
    const [hiddenInputs, setHiddenInputs] = usePageMemory<Record<string, boolean>>(`${memoryKey}:hiddenInputs`, {});
    const [endedInputs, setEndedInputs] = usePageMemory<string[]>(`${memoryKey}:endedInputs`, []);
    const [stopping, setStopping] = useState<'run' | 'project' | 'flow' | null>(null);
    const cancelling = stopping !== null;
    const [sending, setSending] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [, tick] = useState(0);
    const inputField = useRef<HTMLInputElement>(null);
    const taskId = run.plan.work_to_task[selected];
    const task = run.plan.units[taskId];
    const prompt = run.prompts[taskId];
    const interactive = 'interactive' in task.config.body.config && task.config.body.config.interactive;
    const canInput = run.stepStates[selected] === 'Running' && interactive && !readOnly && run.state === 'Running' && run.taskStates[taskId] === 'Running' && !endedInputs.includes(taskId);
    const hidden = hiddenInputs[taskId] ?? Boolean(prompt?.password);
    const password = Boolean(prompt?.password || hidden);
    const input = inputs[taskId] ?? '';
    const runningStep = page.ids.find(id => run.stepStates[id] === 'Running');
    const logs = flowLogs(run, page.ids, onlySelected ? selected : undefined);
    const completed = run.plan.order.filter(id => settled(run.stepStates[id] ?? 'Pending')).length;
    const percent = completion(run, run.plan.order);
    const waitingPages = pages.filter(item => item.ids.some(id => run.prompts[run.plan.work_to_task[id]]?.waiting && run.stepStates[id] === 'Running'));
    useEffect(() => {
        if (followingStep && runningStep) setSelectedId(runningStep);
    }, [runningStep, followingStep]);
    useEffect(() => {
        if (canInput && prompt?.waiting && prompt.password) inputField.current?.focus({preventScroll: true});
    }, [canInput, prompt?.waiting, taskId]);
    useEffect(() => {
        if (run.state !== 'Running') return;
        const timer = setInterval(() => tick(n => n + 1), 1000);
        return () => clearInterval(timer);
    }, [run.state]);

    function openFlow(id: string) {
        setFlowId(id);
    }

    async function send(eof: boolean) {
        if (!canInput || sending || (!eof && !input)) return;
        setSending(true);
        try {
            await api.sendInput(run.runId, taskId, eof ? null : input, password);
            if (eof) setEndedInputs(old => [...old, taskId]);
            setInputs(old => ({...old, [taskId]: ''}));
        } catch (e) {
            toast(errorText(e), true);
        } finally {
            setSending(false);
        }
    }

    const currentScope = run.plan.steps[page.ids[0]];
    const projectActive = Object.values(run.plan.steps).some(step => step.project_id === currentScope.project_id && !settled(run.stepStates[step.step_id] ?? 'Pending'));
    const flowActive = Object.values(run.plan.steps).some(step => step.project_id === currentScope.project_id && step.flow_id === currentScope.flow_id && !settled(run.stepStates[step.step_id] ?? 'Pending'));

    async function cancel(scope: 'run' | 'project' | 'flow' = 'run') {
        const title = scope === 'run' ? tr("Cancel this run?") : scope === 'project' ? tr("Stop current project?") : tr("Stop current flow?");
        const label = scope === 'run' ? tr("Cancel run") : scope === 'project' ? tr("Stop project") : tr("Stop flow");
        const description = scope === 'run' ? tr("Cancel all flows in this run. Completed steps and logs remain.") : (scope === 'project' ? currentScope.project_name : currentScope.project_name + ' / ' + currentScope.flow_name) + tr(": stop running and queued steps on all target servers, retaining completed steps and logs. Dependents of stopped steps are skipped; shared tasks still needed by other scopes continue.");
        if (cancelling || !await confirm({title, description, label, danger: true})) return;
        setStopping(scope);
        try {
            await api.cancelRun(run.runId, scope === 'run' ? undefined : {projectId: currentScope.project_id, ...(scope === 'flow' ? {flowId: currentScope.flow_id} : {})});
        } catch (error) {
            toast(errorText(error), true);
        } finally {
            setStopping(null);
        }
    }

    async function exportLogs() {
        setExporting(true);
        try {
            const result = await api.saveText(logs.map(log => `[${dateTime(log.timestamp)}] [${log.stream}] ${stripAnsi(log.text)}`).join(''), `${page.name}-${run.runId}.log`);
            if (result) toast(tr("Logs exported"));
        } catch (e) {
            toast(errorText(e), true);
        } finally {
            setExporting(false);
        }
    }

    return <div className="run-panel">
        <div className="run-overview"><h2
            title={`${run.plan.projects.map(p => p.name).join('、')} · ${dateTime(run.startedAt)}`}>{run.plan.projects.map(p => p.name).join('、')}<span
            className="run-title-count">[{new Set(Object.values(run.plan.steps).map(s => s.flow_id)).size}-{run.plan.order.length}]</span>
        </h2><StateBadge state={run.state}/><span className="run-completed"
                                                  title={tr("Processed steps")}>{completed}/{run.plan.order.length}</span>
            <div className="run-progress" role="progressbar" aria-label={tr("Overall progress")} aria-valuemin={0}
                 aria-valuemax={100} aria-valuenow={percent}><i
                style={{width: `${percent}%`}}/><span>{percent}% · {duration(run.startedAt, run.finishedAt)}</span>
            </div>
            <div className="button-row">
                <button className="icon-button" title={tr("Export displayed logs")} aria-label={tr("Export logs")} disabled={exporting}
                        onClick={() => void exportLogs()}><Icon name="export" size={17}/></button>
                {run.state !== 'Running' &&
                    <button className="button primary small" disabled={preparing} onClick={() => onRerun(run.plan)}>
                        <Icon name="refresh" size={15}/>{preparing ? tr("Preparing…") : tr("Run again")}
                    </button>}{!readOnly && run.state === 'Running' && <>
                <button className="button small danger-text"
                        title={tr("Stop current flow:") + currentScope.project_name + ' / ' + currentScope.flow_name}
                        disabled={cancelling || !run.runId || !flowActive} onClick={() => void cancel('flow')}><Icon
                    name="stop" size={13}/>{stopping === 'flow' ? tr("Stopping…") : tr("Stop flow")}</button>
                <button className="button small danger-text" title={tr("Stop current project:") + currentScope.project_name}
                        disabled={cancelling || !run.runId || !projectActive} onClick={() => void cancel('project')}>
                    <Icon name="stop" size={13}/>{stopping === 'project' ? tr("Stopping…") : tr("Stop project")}</button>
            </>}{!readOnly && run.state === 'Running' &&
                <button className="button small danger-text" disabled={cancelling || !run.runId}
                        onClick={() => void cancel()}><Icon name="stop"
                                                            size={14}/>{stopping === 'run' ? tr("Cancelling…") : tr("Cancel")}
                </button>}</div>
        </div>
        <div className="run-flow-pages" role="tablist" aria-label={tr("Run flow tabs")}>{pages.map(item => {
            const waiting = item.ids.some(id => run.prompts[run.plan.work_to_task[id]]?.waiting && run.stepStates[id] === 'Running');
            return <button role="tab" aria-selected={page.key === item.key} key={item.key}
                           className={page.key === item.key ? 'active' : ''}
                           title={`${item.project} / ${item.name}${waiting ? tr(" · Input available") : ''}`}
                           onClick={() => openFlow(item.key)}>{run.plan.projects.length > 1 ? item.project + ' / ' : ''}{item.name}[{completion(run, item.ids)}%]{waiting &&
                <span className="input-attention-dot"/>}</button>;
        })}</div>
        {waitingPages.length > 0 && !readOnly && run.state === 'Running' &&
            <div className="waiting-input-banner" role="status"><Icon name="terminal"
                                                                      size={16}/><strong>{tr("Input available")}</strong>{waitingPages.map(item =>
                <button className="text-button" key={item.key} onClick={() => openFlow(item.key)}>{item.name}<Icon
                    name="arrow" size={13}/></button>)}</div>}
        <div className="run-columns">
            <section className="run-step-list">
                <div className="panel-heading"><h3>{tr("Steps")}</h3>{!readOnly &&
                    <label className="checkbox-row" title={tr("Automatically select the running step.")}><input type="checkbox"
                                                                                           checked={followingStep}
                                                                                           onChange={e => setFollowingStep(e.target.checked)}/>{tr("Follow execution")}</label>}
                </div>
                {page.ids.map((id, index) => {
                    const step = run.plan.steps[id];
                    const unit = run.plan.units[run.plan.work_to_task[id]];
                    const state = run.stepStates[id] ?? 'Pending';
                    return <div
                        key={id}>{step.group_name && (index === 0 || run.plan.steps[page.ids[index - 1]].group_name !== step.group_name) &&
                        <div className="run-group-heading"
                             title={step.group_mode ? tr(GROUP_HINT[step.group_mode]) : undefined}>
                            <strong>{step.group_name}</strong><small>{step.group_mode ? tr(GROUP_LABEL[step.group_mode]).replace(tr("Execute"), '').replace(tr("Continue when finished"), '') : ''}</small>
                        </div>}
                        <button className={`run-step ${id === selected ? 'selected' : ''}`} onClick={() => {
                            setSelectedId(id);
                            setFollowingStep(false);
                        }}
                                title={run.reasons[id] || tr("{0} attempted {1} times",[unit.source_steps.length > 1 ? '共享任务; ' : '',run.attempts[unit.unit_id] ?? 0])}>
                            <span className={`run-state-icon state-${state.toLowerCase()}`}><Icon
                                name={state === 'Success' ? 'check' : state === 'Failed' ? 'close' : STEP_ICON[unit.config.body.type]}
                                size={17}/></span><span className="run-step-copy"><strong>{step.name}</strong><progress
                            aria-label={tr("{0} progress",[step.name])} max="100" value={stepPercent(run, id)}/></span><span
                            className="run-step-percent">{stepPercent(run, id)}%</span>{run.prompts[unit.unit_id]?.waiting && state === 'Running' ?
                            <span className="input-attention-dot" title={tr("Input available")}/> : <StateBadge state={state}/>}
                        </button>
                    </div>;
                })}</section>
            <section className="output-panel">
                <div className="output-toolbar"><span><Icon name="terminal"
                                                            size={17}/><strong>{run.plan.steps[selected].name}</strong></span>
                    <div><label><input type="checkbox" checked={onlySelected}
                                       onChange={e => setOnlySelected(e.target.checked)}/>{tr("Current step only")}</label><label><input
                        type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)}/>{tr("Follow output")}</label>
                    </div>
                </div>
                <div className="terminal-output"><AnsiTerminal
                    viewKey={`${run.runId}/${page.key}/${onlySelected ? selected : 'all'}`} follow={follow}
                    label={tr("{0} run log",[page.name])}
                    chunks={logs.length ? ansiLogChunks(logs, log => !onlySelected && log.task_id ? page.ids.filter(id => run.plan.work_to_task[id] === log.task_id).map(id => run.plan.steps[id].name).join(' / ') : '') : [tr("Waiting for output…")]}/>
                </div>
                {run.reasons[selected] &&
                    <div className="task-reason"><Icon name="warning" size={15}/>{run.reasons[selected]}</div>}
                {!readOnly && interactive && run.state === 'Running' &&
                    <form className={`stdin-form ${canInput && prompt?.waiting ? 'awaiting-input' : ''}`}
                          onSubmit={e => {
                              e.preventDefault();
                              void send(false);
                          }}>{canInput && prompt?.waiting &&
                        <div className="input-prompt-message"><Icon name="terminal" size={16}/>{prompt.message}</div>}
                        <div className="stdin-controls">
                            <button type="button" className="icon-button"
                                    title={hidden ? tr("Show input; passwords are still excluded from logs") : tr("Hide input")}
                                    aria-label={hidden ? tr("Show input") : tr("Hide input")}
                                    onClick={() => setHiddenInputs(old => ({...old, [taskId]: !hidden}))}><Icon
                                name={hidden ? 'eyeoff' : 'eye'} size={18}/></button>
                            <input ref={inputField} type={hidden ? 'password' : 'text'}
                                                               autoComplete="off"
                                                               aria-label={prompt?.password ? tr("Password input") : tr("Command input")}
                                                               value={input} disabled={!canInput || sending}
                                                               onChange={e => setInputs(old => ({
                                                                   ...old,
                                                                   [taskId]: e.target.value
                                                               }))}
                                                               placeholder={endedInputs.includes(taskId) ? tr("Input closed") : canInput ? tr("Type and press Enter to send") : tr("Waiting for step execution")}/>

                            <button className="button primary" disabled={!canInput || sending || !input}><Icon
                                name="arrow" size={16}/>{tr("Send")}</button>
                            <button type="button" className="icon-button" title={tr("Close input for current step (EOF)")}
                                    aria-label={tr("Close input for current step")} disabled={!canInput || sending}
                                    onClick={() => void send(true)}><Icon name="stop" size={16}/></button>
                        </div>
                    </form>}
            </section>
        </div>
    </div>;
}
