import { t as tr } from "../i18n";
import { ProjectOverview } from '../features/projects/ProjectOverview';
import { useState } from 'react';
import { useWorkspace } from '../stores/WorkspaceStore';
import { useFeedback } from '../components/Feedback';
import { WorkflowEditor } from '../features/workflow/WorkflowEditor';
import { TargetServerPicker } from '../features/servers/TargetServerPicker';
import { VariablesEditor } from '../features/projects/VariablesEditor';
import { ProjectSettings } from '../features/projects/ProjectSettings';
import { Icon } from '../components/Icon';
import { api } from '../api/client';
import { errorText } from '../utils/format';
import { requestExchange } from '../utils/exchange';
import type { RunSelection, WorkProject } from '../types';
export function ProjectsPage({ onNew, onRun, onSelectFlows, preparing }: { onNew: () => void; onRun: (selection: string[] | RunSelection) => void; onSelectFlows: () => void; preparing: boolean }) {
  const store = useWorkspace(); const { setProjectTab: setTab } = store; const { toast } = useFeedback();
  const tab = ['flow', 'targets', 'variables', 'settings'].includes(store.projectTab) ? store.projectTab : 'flow';
  const [copying, setCopying] = useState('');
  if (!store.workspace) return null;
  async function copy(project: WorkProject) { if (copying) return; setCopying(project.project_id); try { const copy = await api.duplicateProject(project); const name = copy.name; let n = 2; while (store.workspace!.projects.some(p => p.name === copy.name)) copy.name = `${name} ${n++}`; store.update(w => { w.projects.push(copy); }); toast(tr("Project copied")); } catch (e) { toast(errorText(e), true); } finally { setCopying(''); } }
  if (!store.project) return <ProjectOverview onNew={onNew} onRun={onRun} preparing={preparing} copy={copy} copying={copying}/>;
  return <div className="project-detail"><div className="project-tabs" role="tablist" aria-label={tr("Project configuration")}>{[['flow', tr("Execution flows"), 'link'], ['targets', tr("Target servers"), 'server'], ['variables', tr("Variables and environment"), 'code'], ['settings', tr("Settings"), 'settings']].map(([value, name, icon]) => <button key={value} role="tab" aria-selected={tab === value} onClick={() => setTab(value)} className={tab === value ? 'active' : ''}><Icon name={icon as 'link'} size={15} />{name}</button>)}<div className="project-exchange-actions"><button className="icon-button" title={tr("Export project")} aria-label={tr("Export current project")} onClick={() => requestExchange({ direction: 'export', kind: 'project', projectId: store.project!.project_id })}><Icon name="export" size={15} /></button><button className="icon-button" title={tr("Import flow")} aria-label={tr("Import flows into current project")} onClick={() => requestExchange({ direction: 'import', kind: 'flow', projectId: store.project!.project_id })}><Icon name="import" size={15} /></button></div></div><div className="project-tab-content">{tab === 'flow' && <WorkflowEditor key={store.flow?.flow_id ?? 'empty'} onTargets={() => setTab('targets')} onRun={onRun} onSelectFlows={onSelectFlows} preparing={preparing} />}{tab === 'targets' && <TargetServerPicker />}{tab === 'variables' && <VariablesEditor key={store.project.project_id} />}{tab === 'settings' && <ProjectSettings />}</div></div>;
}
