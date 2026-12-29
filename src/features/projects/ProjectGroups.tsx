import { t as tr } from "../../i18n";
import { useState } from 'react';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { useFeedback } from '../../components/Feedback';
import { Select } from '../../components/Select';
import { Modal } from '../../components/Modal';
import { Icon } from '../../components/Icon';
import { moveToTarget, sortDragProps } from '../../utils/drag-order';
export function ProjectGroupPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const store = useWorkspace(); const [open,setOpen]=useState(false);
  const names=[...new Set([...(store.workspace?.settings.project_groups??[]),...(store.workspace?.projects.map(p=>p.project_group??'')??[])].filter(Boolean))];
  return <div className="button-row"><Select aria-label={tr("Project category")} value={value} onChange={e=>onChange(e.target.value)}><option value="">{tr("Uncategorized")}</option>{names.map(name=><option key={name}>{name}</option>)}</Select><button className="icon-button" title={tr("Manage project categories")} onClick={()=>setOpen(true)}><Icon name="edit" size={15}/></button>{open&&<ProjectGroupsDialog onClose={()=>setOpen(false)}/>}</div>;
}
/** Membership editing is separate from defining and ordering group names. */
export function ProjectGroupingDialog({ onClose }: { onClose: () => void }) {
  const store = useWorkspace();
  const [query, setQuery] = useState(''), [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState(''), [managing, setManaging] = useState(false);
  const projects = store.workspace!.projects;
  const names = [...new Set([...(store.workspace!.settings.project_groups ?? []), ...projects.map(p => p.project_group ?? '')].filter(Boolean))];
  const filtered = projects.filter(p => `${p.name} ${p.project_group ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedIds = selected.filter(id => projects.some(p => p.project_id === id));
  const destination = names.includes(target) ? target : '';
  const allChecked = !!filtered.length && filtered.every(p => selectedIds.includes(p.project_id));
  function assign(ids: string[], group: string) {
    const members = new Set(ids);
    store.update(w => { w.projects.forEach(p => { if (members.has(p.project_id)) p.project_group = group; }); });
  }
  return <Modal title={tr("Edit project grouping")} onClose={onClose} wide>
    <div className="modal-body">
      <div className="project-membership-toolbar">
        <input aria-label={tr("Search projects for grouping")} placeholder={tr("Search projects or categories")} value={query} onChange={e => setQuery(e.target.value)} />
        <button className="button" onClick={() => setManaging(true)}><Icon name="folder" size={15} />{tr("Manage categories")}</button>
      </div>
      <div className="project-membership-batch">
        <Select aria-label={tr("Batch target category")} value={destination} onChange={e => setTarget(e.target.value)}>
          <option value="">{tr("Uncategorized")}</option>{names.map(name => <option key={name}>{name}</option>)}
        </Select>
        <button className="button" disabled={!selectedIds.length} onClick={() => assign(selectedIds, destination)}>{tr("Apply to selected [")}{selectedIds.length}]</button>
      </div>
      <div className="data-table project-membership-table">
        <div className="table-head">
          <input type="checkbox" aria-label={tr("Select displayed projects for grouping")} checked={allChecked}
            ref={el => { if (el) el.indeterminate = !allChecked && filtered.some(p => selectedIds.includes(p.project_id)); }}
            onChange={e => setSelected(e.target.checked ? [...new Set([...selectedIds, ...filtered.map(p => p.project_id)])] : selectedIds.filter(id => !filtered.some(p => p.project_id === id)))} />
          <span>{tr("Projects [")}{filtered.length}]</span><span>{tr("Assigned category")}</span>
        </div>
        {filtered.map(p => <div className="table-row" key={p.project_id}>
          <input type="checkbox" aria-label={tr("Select project {0} for grouping",[p.name])} checked={selectedIds.includes(p.project_id)}
            onChange={e => setSelected(e.target.checked ? [...selectedIds, p.project_id] : selectedIds.filter(id => id !== p.project_id))} />
          <strong title={p.name}>{p.name}</strong>
          <Select aria-label={tr("Category for {0}",[p.name])} value={p.project_group ?? ''} onChange={e => assign([p.project_id], e.target.value)}>
            <option value="">{tr("Uncategorized")}</option>{names.map(name => <option key={name}>{name}</option>)}
          </Select>
        </div>)}
        {!filtered.length && <div className="table-empty">{tr("No matching projects")}</div>}
      </div>
    </div>
    <div className="modal-footer"><button className="button primary" title={tr("Group changes remain in the draft; use the main Save button to persist them")} onClick={onClose}>{tr("Done")}</button></div>
    {managing && <ProjectGroupsDialog onClose={() => setManaging(false)} />}
  </Modal>;
}
export function ProjectGroupsDialog({onClose}:{onClose:()=>void}) {
  const store=useWorkspace(),{toast}=useFeedback(); const [name,setName]=useState('');
  const names=[...new Set([...(store.workspace!.settings.project_groups??[]),...store.workspace!.projects.map(p=>p.project_group??'')].filter(Boolean))];
  const update=(edit:(groups:string[])=>void)=>store.update(w=>{const groups=[...names];edit(groups);w.settings.project_groups=groups;});
  return <Modal title={tr("Project category")} onClose={onClose}><div className="modal-body"><div className="button-row"><input aria-label={tr("New category name")} value={name} maxLength={64} onChange={e=>setName(e.target.value)}/><button className="button" disabled={!name.trim()} onClick={()=>{const next=name.trim();if(names.includes(next)){toast(tr("Category already exists"),true);return;}update(g=>g.push(next));setName('');}}>{tr("Added")}</button></div><div className="group-member-list">{names.map((group,index)=><div key={group} className="button-row" {...sortDragProps('project-group',group,(a,b)=>update(g=>moveToTarget(g,a,b,x=>x)))}><span className="sort-handle" title={tr("Drag to reorder")} aria-hidden="true">⠿</span><input aria-label={tr("Category {0}",[group])} defaultValue={group} maxLength={64} onBlur={e=>{const next=e.target.value.trim();if(!next||names.includes(next)&&next!==group){e.target.value=group;return;}if(next!==group)store.update(w=>{w.settings.project_groups=names.map(n=>n===group?next:n);w.projects.forEach(p=>{if(p.project_group===group)p.project_group=next;});});}}/><button className="icon-button" title={tr("Move category up")} disabled={!index} onClick={()=>update(g=>{[g[index-1],g[index]]=[g[index],g[index-1]];})}><Icon name="up" size={14}/></button><button className="icon-button" title={tr("Move category down")} disabled={index===names.length-1} onClick={()=>update(g=>{[g[index+1],g[index]]=[g[index],g[index+1]];})}><Icon name="down" size={14}/></button><button className="icon-button danger-text" title={tr("Delete category (keep projects)")} onClick={()=>store.update(w=>{w.settings.project_groups=names.filter(n=>n!==group);w.projects.forEach(p=>{if(p.project_group===group)p.project_group='';});})}><Icon name="trash" size={14}/></button></div>)}</div></div><div className="modal-footer"><button className="button primary" onClick={onClose}>{tr("Done")}</button></div></Modal>;
}
