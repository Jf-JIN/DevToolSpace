import {usePluginText} from './localization';
import { Select } from '../../../plugin-tools/ui/Select';
import { useEffect, useRef, useState } from 'react';
import type { DevToolSpacePluginSDK, PluginProject } from '../../../plugin-tools/index';
import { parsePyInstallerCommands } from './command';
import { type BuildPlatform, type CommandShell, type ParsedPyInstaller, type PyInstallerConfig } from './model';
import { errorMessage, Field, Modal } from './controls';
import { CapabilityButton } from './access';
type Props = { sdk: DevToolSpacePluginSDK; platform: BuildPlatform; cwd: string; projects: PluginProject[]; projectId: string; onClose(): void; onImport(config: PyInstallerConfig): void };
export function ImportCommand({ sdk, platform, cwd, projects, projectId, onClose, onImport }: Props) {
  const tr=usePluginText();

  const [text, setText] = useState(''), [filename, setFilename] = useState(''), [shell, setShell] = useState<CommandShell | 'auto'>('auto');
  const [base, setBase] = useState(cwd), [variables, setVariables] = useState(''), [selectedProject, setSelectedProject] = useState(projectId);
  const [results, setResults] = useState<ParsedPyInstaller[]>([]), [index, setIndex] = useState(0), [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = results[index];
  const changed = () => { setResults([]); setError(''); };
  const fail = (reason: unknown) => { if (alive.current) setError(errorMessage(reason)); };
  const analyze = () => {
    setError(''); setResults([]);
    try { const values: Record<string, string> = Object.create(null);
      for (const line of variables.split(/\r?\n/).filter(v => v.trim())) { const equals = line.indexOf('='); if (equals < 1) throw new Error(tr("变量请按 NAME=VALUE 每行填写一项.")); values[line.slice(0, equals).trim()] = line.slice(equals + 1); }
      const parsed = parsePyInstallerCommands(text.replace(/^\uFEFF/, ''), { shell, platform, cwd: base, variables: values, filename }); setIndex(0); setResults(parsed);
    } catch (reason) { fail(reason); }
  };
  const read = async () => { setBusy(true); try { const file = await sdk.ui.readText(); if (file && alive.current) { changed(); setText(file.contents); setFilename(file.path); } } catch (reason) { fail(reason); } finally { if (alive.current) setBusy(false); } };
  const readVariables = async () => { setBusy(true); try { const result = await sdk.workspace.variables(selectedProject); if (alive.current) { changed(); setVariables(Object.entries({ ...result.environment, ...result.project, ...result.builtins }).map(([key, value]) => `${key}=${value}`).join('\n')); } } catch (reason) { fail(reason); } finally { if (alive.current) setBusy(false); } };
  const warnings = Boolean(current?.issues.length);
  return <Modal title={tr("导入 PyInstaller 命令")} wide onClose={onClose} footer={<><span className="pi-muted">{current ? tr("{0} 个入口", [current.config.inputs.length]) : filename.replace(/\\/g, '/').split('/').pop()}</span><button type="button" onClick={onClose}>{tr("取消")}</button><button type="button" className="primary" disabled={!current || busy} title={!current ? tr("请先解析有效的 PyInstaller 命令") : undefined} onClick={() => { if (current) onImport(current.config); }}>{warnings ? tr("确认问题并导入") : tr("导入配置")}</button></>}>
    <div className="pi-actions"><CapabilityButton permission="ui.dialogs" type="button" onClick={() => void read()} disabled={busy}>{tr("打开命令文件")}</CapabilityButton><Select aria-label={tr("导入命令格式")} value={shell} onChange={event => { changed(); setShell(event.target.value as typeof shell); }}><option value="auto">{tr("自动识别")}</option><option value="cmd">CMD</option><option value="powershell">PowerShell</option><option value="sh">Shell</option></Select><input aria-label={tr("起始工作目录")} placeholder={tr("起始工作目录(可选)")} value={base} onChange={event => { changed(); setBase(event.target.value); }} title={tr("用于还原相对路径与 cd ..; 未填写时优先使用导入文件所在目录.")} /></div>
    <textarea className="pi-code pi-import-source" aria-label={tr("待导入的命令")} placeholder={'cd /d C:\\project\nset APP=main.py\npython -m PyInstaller --onefile %APP%'} value={text} onChange={event => { changed(); setText(event.target.value); }} spellCheck={false} />
    <details><summary title={tr("只进行静态文本解析, 不执行 Shell 表达式、命令替换或导入文本.")}>{tr("变量解析")}</summary><div className="pi-variable-tools"><Select aria-label={tr("变量所属项目")} value={selectedProject} onChange={event => setSelectedProject(event.target.value)}><option value="">{tr("选择项目")}</option>{projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}</Select><CapabilityButton permission="workspace.variables" type="button" disabled={!selectedProject || busy} title={!selectedProject ? tr("请先选择项目") : tr("需要“读取项目变量值”权限; 读取项目变量与自动载入的本地环境变量.")} onClick={() => void readVariables()}>{tr("读取项目变量")}</CapabilityButton></div><Field label={tr("补充变量")} hint={tr("NAME=VALUE, 每行一项. 可填写未从前置赋值中得到的环境变量; 不会执行任何表达式.")}><textarea aria-label={tr("补充变量")} rows={3} value={variables} onChange={event => { changed(); setVariables(event.target.value); }} spellCheck={false} /></Field></details>
    <div className="pi-actions"><button type="button" className="primary" disabled={!text.trim() || busy} title={!text.trim() ? tr("请粘贴命令或打开命令文件") : undefined} onClick={analyze}>{tr("解析命令")}</button>{results.length > 1 && <Select aria-label={tr("选择导入的 PyInstaller 命令")} value={index} onChange={event => setIndex(Number(event.target.value))}>{results.map((result, i) => <option key={i} value={i}>{i + 1}. {result.config.inputs.join(', ') || tr("版本 / 帮助")}</option>)}</Select>}</div>
    {error && <div className="pi-alert error" role="alert">{tr(error)}</div>}
    {current && <div className="pi-import-review"><div className="pi-review-line"><strong>{current.config.inputs.join(' · ') || (current.config.options.help ? tr("命令帮助") : tr("版本信息"))}</strong><span>{current.config.shell.toUpperCase()}</span></div><div className="pi-muted pi-selectable" title={current.config.cwd}>{current.config.cwd || tr("未指定工作目录")}</div>{current.issues.map((issue, i) => <div key={i} className="pi-warning">△ {tr(issue.message)}{issue.value && <code>{issue.value}</code>}</div>)}</div>}
  </Modal>;
}
