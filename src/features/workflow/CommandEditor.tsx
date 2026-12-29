import { t as tr } from "../../i18n";
import { Select } from '../../components/Select';
import { useRef, type ReactNode, type RefObject } from 'react';
import { MenuPicker } from '../../components/MenuPicker';
import { Field, PathInput } from '../../components/Fields';
import { Icon } from '../../components/Icon';
import { useFeedback } from '../../components/Feedback';
import { SHELLS } from '../../constants/ui';
import { useWorkspace } from '../../stores/WorkspaceStore';
import { useInterpreterCandidates } from '../../hooks/useInterpreterCandidates';
import type { InterpreterConfig, InterpreterProbeTarget, StepBody } from '../../types';
import { ScriptEditor, type ScriptEditorHandle } from '../../components/ScriptEditor';
import { customInterpreter, interpreterConfig, interpreterId, INTERPRETER_SYNTAX } from '../../utils/interpreters';
import { commandText } from '../../utils/command';
import { errorText } from '../../utils/format';
export function CommandEditor({ body, edit, variables, editorRef, probeBindingId }: {
  body: Extract<StepBody, { type: 'LocalCommand' | 'RemoteCommand' }>; edit: (update: (body: StepBody) => void) => void;
  probeBindingId?: string; variables?: ReactNode; editorRef: RefObject<ScriptEditorHandle | null>;
}) {
  const { project, boot } = useWorkspace(); const { toast } = useFeedback();
  const platform = boot?.app_paths?.platform ?? 'windows';
  const bindingId = body.type === 'RemoteCommand' ? probeBindingId ?? body.config.binding_id : '';
  const binding = project?.ssh_bindings.find(item => item.binding_id === bindingId);
  const target: InterpreterProbeTarget | null = body.type === 'LocalCommand' ? { type: 'local' } : binding ? { type: 'remote', binding } : null;
  const probe = useInterpreterCandidates(target, platform);
  const source = body.config.source; const script = source?.type === 'script';
  const savedScript = useRef(source?.type === 'script' ? source : { type: 'script' as const, path: '', arguments: '' });
  const savedCustom = useRef<InterpreterConfig>(body.config.interpreter?.source === 'custom' ? structuredClone(body.config.interpreter) : customInterpreter());
  if (source?.type === 'script') savedScript.current = source;
  if (body.config.interpreter?.source === 'custom') savedCustom.current = structuredClone(body.config.interpreter);
  const current = body.config.interpreter;
  const selected = current?.source === 'custom' || (body.config.kind === 'Custom' && !current) ? 'custom'
    : current ? interpreterId(current.name, current.executable) : probe.candidates.find(item => item.kind === body.config.kind)?.id ?? 'current';
  const missing = selected !== 'custom' && !probe.candidates.some(item => item.id === selected);
  const selectedLabel = current ? current.name : SHELLS.find(item => item.value === body.config.kind)?.label ?? tr("Current interpreter");
  const syntax = current?.syntax;
  function selectInterpreter(value: string) {
    if (value === 'current') return;
    if (value === 'custom') { edit(b => { if ('command' in b.config) { b.config.kind = 'Custom'; b.config.interpreter = structuredClone(savedCustom.current); } }); return; }
    const candidate = probe.candidates.find(item => item.id === value); if (!candidate) return;
    edit(b => { if ('command' in b.config) { b.config.kind = candidate.kind; b.config.interpreter = interpreterConfig(candidate); } });
  }
  function changeCustom(update: (config: InterpreterConfig) => void) {
    edit(b => { if ('command' in b.config) { const next = structuredClone(b.config.interpreter ?? customInterpreter()); update(next); next.source = 'custom'; next.name = 'Custom'; b.config.interpreter = next; b.config.kind = 'Custom'; } });
  }
  async function refresh() {
    const name = target?.type === 'remote' ? target.binding.name : tr("Local");
    try { const candidates = await probe.refresh(); toast(tr("{0} interpreters refreshed: {1}",[name,candidates.length])); }
    catch (error) { toast(tr("Could not refresh {0} interpreters: {1}",[name,errorText(error)]), true); }
  }
  const custom = current ?? savedCustom.current;
  return <div className="command-source-editor">
    <div className="command-tabs"><div className="segmented-control" role="tablist" aria-label={tr("Command source")}>
      <button role="tab" aria-selected={!script} onClick={() => { if (script) edit(b => { if ('command' in b.config) b.config.source = { type: 'text' }; }); }}>{tr("Script text")}</button>
      <button role="tab" aria-selected={script} onClick={() => { if (!script) edit(b => { if ('command' in b.config) b.config.source = { ...savedScript.current }; }); }}>{tr("Script file")}</button>
    </div>{variables}</div>
    <div className="code-field">{script ? <div className="script-file-fields">
      <Field label={body.type === 'LocalCommand' ? tr("Script path") : tr("Remote script path")} hint={tr("Project variables are supported. Enter script arguments separately.")}>
        {body.type === 'LocalCommand' ? <div data-variable="script"><PathInput baseDir={project?.root_dir} pathVariables={{...project?.variables,'project.root':project?.root_dir??'','project.name':project?.name??''}} label={tr("Script file path")} kind="file" filename={syntax === 'python' ? 'main.py' : syntax === 'javascript' ? 'main.js' : body.config.kind === 'Bash' || body.config.kind === 'Sh' ? 'deploy.sh' : 'build.ps1'} value={source.path} onChange={path => edit(b => { if ('command' in b.config && b.config.source?.type === 'script') b.config.source.path = path; })} /></div>
          : <input data-variable="script" aria-label={tr("Script file path")} value={source.path} onChange={e => edit(b => { if ('command' in b.config && b.config.source?.type === 'script') b.config.source.path = e.target.value; })} />}
      </Field><Field label={tr("Arguments")}><input data-variable="arguments" aria-label={tr("Script arguments")} value={source.arguments} onChange={e => edit(b => { if ('command' in b.config && b.config.source?.type === 'script') b.config.source.arguments = e.target.value; })} /></Field>
      <pre className="script-call-preview" aria-label={tr("Script invocation preview")}>{commandText(body)}</pre>
    </div> : <ScriptEditor value={body.config.command} kind={body.config.kind} syntax={syntax} editorRef={editorRef} onChange={command => edit(b => { if ('command' in b.config) b.config.command = command; })} />}</div>
    <div className="command-executor"><Field className="interpreter-field" label={tr("Interpreter")}><div className="interpreter-picker">
      <MenuPicker ariaLabel={tr("Command interpreter")} value={missing ? 'current' : selected} title={current?.executable ?? probe.candidates.find(item => item.id === selected)?.path} label={<span className="interpreter-label"><strong>{selected === 'custom' ? tr("Custom") : probe.candidates.find(item => item.id === selected)?.label ?? (current?.name || selectedLabel)}</strong>{probe.candidates.find(item => item.id === selected)?.version && <small>{probe.candidates.find(item => item.id === selected)!.version?.match(/\d+(?:\.\d+){1,3}/)?.[0] ?? probe.candidates.find(item => item.id === selected)!.version}</small>}</span>} onSelect={selectInterpreter} options={[
        ...(missing ? [{ value: 'current', label: <span>{current?.name || selectedLabel}{tr("(current configuration)")}</span>, title: current?.executable }] : []),
        ...probe.candidates.map(item => ({ value: item.id, title: `${item.path}${item.version ? '\n' + item.version : ''}`, label: <span className="interpreter-label"><strong>{tr(item.label)}</strong>{item.version && <small>{item.version.match(/\d+(?:\.\d+){1,3}/)?.[0] ?? item.version}</small>}</span> })),
        { value: 'custom', label: tr("Custom") },
      ]} />
      <button type="button" className="icon-button interpreter-refresh" aria-label={tr("Refresh interpreter candidates")} disabled={!target || probe.status === 'loading'} title={!target ? tr("Select a target server first") : probe.status === 'loading' ? tr("Refreshing interpreter candidates") : target.type === 'local' ? tr("Refresh local interpreter candidates") : tr("Refresh interpreters for “{0}”",[target.binding.name])} onClick={() => void refresh()}><Icon name="refresh" size={15} className={probe.status === 'loading' ? 'spinning' : ''} /></button>
      {probe.status === 'error' && <span className="danger-text" title={probe.error} role="status" aria-label={tr("Could not refresh interpreters")}><Icon name="warning" size={15} /></span>}
    </div></Field><span className="code-encoding" title={tr("Command and output encoding")}>UTF-8</span><span className="muted">{script ? <Icon name="file" size={14} /> : tr("{0} lines",[body.config.command.split('\n').length])}</span></div>
    {body.config.kind === 'Custom' && <div className="custom-interpreter-fields">
      <Field label={tr("Interpreter path")} hint={tr("Use an absolute executable path or a name on PATH. Changes to paths or arguments are saved as Custom.")}><div data-variable="interpreter">
        {body.type === 'LocalCommand' ? <PathInput kind="file" label={tr("Custom interpreter path")} filename={platform === 'windows' ? 'interpreter.exe' : 'interpreter'} value={custom.executable} onChange={value => changeCustom(c => { c.executable = value; })} /> : <input aria-label={tr("Custom interpreter path")} value={custom.executable} onChange={e => changeCustom(c => { c.executable = e.target.value; })} />}
      </div></Field>
      <Field label={tr("Launch arguments")} hint={script ? tr("Passed to the interpreter before the script path. Enter script arguments above.") : tr("Passed before script text, such as -c, -e or -Command.")}><input data-variable={script ? 'interpreter_script_args' : 'interpreter_command_args'} aria-label={tr("Interpreter launch arguments")} value={script ? custom.script_args : custom.command_args} onChange={e => changeCustom(c => { if (script) c.script_args = e.target.value; else c.command_args = e.target.value; })} /></Field>
      <Field label={tr("Syntax")} hint={tr("Controls syntax highlighting only.")}><Select aria-label={tr("Custom interpreter syntax")} value={custom.syntax} onChange={e => changeCustom(c => { c.syntax = e.target.value as InterpreterConfig['syntax']; })}>{INTERPRETER_SYNTAX.map(item => <option key={item.value} value={item.value}>{tr(item.label)}</option>)}</Select></Field>
    </div>}
  </div>;
}
