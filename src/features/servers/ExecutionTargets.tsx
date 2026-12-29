import { t as tr } from "../../i18n";
import type { TargetSelection, WorkProject } from '../../types';
import { selectedTargets } from '../../utils/execution-groups';
export function ExecutionTargets({ project, value, inherited, onChange, flow = false }: { project: WorkProject; value?: TargetSelection; inherited: string[]; onChange: (value: TargetSelection) => void; flow?: boolean }) {
  const ids = selectedTargets(value, inherited); const inherit = value?.mode !== 'selected';
  const available = project.ssh_bindings.filter(b => flow || inherited.includes(b.binding_id));
  const summary = inherit ? tr("{0} targets · All [{1}]",[flow ? '项目' : '流程',inherited.length]) : tr("Selected servers [{0}]",[ids.length]);
  return <div className="execution-targets"><span>{tr("Execution targets")}</span><details className="compact-popover"><summary title={tr("Run in each target server's execution context by default. When servers are explicitly selected, skip this step on others.")}>{summary}</summary><div className="popover-list"><label className="checkbox-row"><input type="checkbox" checked={inherit} onChange={e => onChange(e.target.checked ? { mode: 'inherit' } : { mode: 'selected', bindingIds: [...inherited] })} />{tr("Inherit")}{flow ? tr("Projects") : tr("Flows")}{tr("Targets")}</label>{available.map(b => <label key={b.binding_id} className="checkbox-row" title={`${b.config.username}@${b.config.host}:${b.config.port}`}><input type="checkbox" checked={ids.includes(b.binding_id)} onChange={e => onChange({ mode: 'selected', bindingIds: e.target.checked ? [...new Set([...ids, b.binding_id])] : ids.filter(id => id !== b.binding_id) })} />{b.name}</label>)}{!available.length && <span className="muted">{tr("No project target server selected")}</span>}</div></details></div>;
}
