import type { Workspace as BaseWorkspace } from './generated/Workspace';
import type { WorkProject as BaseProject } from './generated/WorkProject';
import type { WorkFlow as BaseFlow } from './generated/WorkFlow';
import type { WorkStep as BaseStep } from './generated/WorkStep';
import type { StepBody as BaseBody } from './generated/StepBody';
import type { TaskUnit as BaseUnit } from './generated/TaskUnit';
import type { ExecutionPlan as BasePlan } from './generated/ExecutionPlan';
import type { RunHistory as BaseHistory } from './generated/RunHistory';
import type { RunPreview as BasePreview } from './generated/RunPreview';
import type { RunEvent as BaseEvent } from './generated/RunEvent';
import type { Bootstrap as BaseBootstrap } from './generated/Bootstrap';
import type { TemplateInfo as BaseTemplate } from './generated/TemplateInfo';
import type { StoragePaths } from '../utils/storage-paths';
import type { CommandKind as BaseCommandKind } from './generated/CommandKind';
import type { SshBinding } from './generated/SshBinding';

// Frontend review extensions. Keep the generated Rust contracts untouched during the UI phase.
export type CommandSource = { type: 'text' } | { type: 'script'; path: string; arguments: string };
export type CommandKind = BaseCommandKind | 'Custom';
export type InterpreterSyntax = 'powershell' | 'shell' | 'batch' | 'python' | 'javascript' | 'plain';
export type InterpreterConfig = { source: 'probe' | 'custom'; name: string; executable: string; command_args: string; script_args: string; syntax: InterpreterSyntax };
export type InterpreterProbeEntry = { name: string; path: string | null; version: string | null; available: boolean };
export type InterpreterProbeTarget = { type: 'local' } | { type: 'remote'; binding: SshBinding };
export type InterpreterCandidate = { id: string; name: string; path: string; version: string | null; kind: CommandKind; label: string; syntax: InterpreterSyntax };
export type EnvironmentSet = { id: string; name: string; scope: 'local' | 'remote' | 'both'; autoLoad: boolean; values: Record<string, string> };
type CommandExtras = { kind: CommandKind; interpreter?: InterpreterConfig; source?: CommandSource; inputPrompt?: 'confirmation' | 'password'; environment_set_ids?: string[]; execution_env?: Record<string, string> };
export type StepBody = { [K in BaseBody['type']]: Extract<BaseBody, { type: K }> extends { config: infer C }
  ? { type: K; config: K extends 'LocalCommand' | 'RemoteCommand' ? Omit<C, 'kind'> & CommandExtras : C } : never }[BaseBody['type']];
export type TargetSelection = { mode: 'inherit' } | { mode: 'selected'; bindingIds: string[] };
export type ExecutionGroup = { id: string; name: string; mode: 'sequence' | 'parallel-all' | 'parallel-any'; step_ids: string[] };
export type StepExport = { name: string; source: 'config' | 'stdout'; field: string; pattern: string; group: number; trim: boolean };
export type WorkStep = Omit<BaseStep, 'step_config'> & { exports?: StepExport[]; targets?: TargetSelection; step_config: Omit<BaseStep['step_config'], 'body'> & { body: StepBody } };
export type WorkFlow = Omit<BaseFlow, 'steps'> & { steps: WorkStep[]; groups?: ExecutionGroup[]; targets?: TargetSelection };
export type WorkProject = Omit<BaseProject, 'flows'> & { flows: WorkFlow[]; project_group?: string; favorite?: boolean; environment_sets?: EnvironmentSet[]; server_refs?: Record<string, string> };
export type Workspace = Omit<BaseWorkspace, 'projects' | 'settings'> & { projects: WorkProject[]; settings: BaseWorkspace['settings'] & { project_groups?: string[] }; servers?: BaseProject['ssh_bindings'] };
export type TaskUnit = Omit<BaseUnit, 'config'> & { config: Omit<BaseUnit['config'], 'body'> & { body: StepBody } };
export type DependencyGate = { mode: 'all' | 'any'; step_ids: string[] };
export type ExecutionPlan = Omit<BasePlan, 'units' | 'projects' | 'steps'> & { units: Record<string, TaskUnit>; projects: WorkProject[];
  steps: Record<string, BasePlan['steps'][string] & { source_step_id?: string; binding_id?: string; server_name?: string; scope_skipped?: boolean; group_name?: string; group_mode?: ExecutionGroup['mode'] }>;
  gates?: Record<string, DependencyGate[]> };
export type RunSelection = { kind: 'projects'; projectIds: string[] }
  | { kind: 'flows'; projectId: string; flowIds: string[]; includeDependencies: boolean }
  | { kind: 'step'; projectId: string; flowId: string; stepId: string; includeDependencies: boolean };
export type RunPreview = Omit<BasePreview, 'plan'> & { plan: ExecutionPlan; selection?: RunSelection; replay?: boolean; draft?: boolean; concurrency?: number };
export type InputPrompt = { message: string; password: boolean; waiting: boolean };
export type RunEvent = BaseEvent | { type: 'Progress'; data: { task_id: string; percent: number } }
  | { type: 'Prompt'; data: InputPrompt & { task_id: string } };
export type RunHistory = Omit<BaseHistory, 'plan' | 'result'> & { plan: ExecutionPlan;
  result: Omit<BaseHistory['result'], 'tasks'> & { tasks: Record<string, TaskUnit> };
  ui?: { progress: Record<string, number>; selection?: RunSelection; prompts?: Record<string, InputPrompt> } };
export type Bootstrap = Omit<BaseBootstrap, 'workspace'> & { workspace: Workspace; app_paths?: StoragePaths };
export type TemplateInfo = BaseTemplate & { origin?: 'builtin' | 'custom'; project?: WorkProject; createdAt?: string };
export type TemplateDraft = { name: string; description: string; project?: WorkProject; flowId?: string; empty?: boolean };
export type PluginInfo = { id: string; name: string; version: string; description: string; author: string; enabled: boolean; kind: 'pyinstaller' | 'command'; command?: string };
