use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;
pub type TextMap = BTreeMap<String, String>;
fn four() -> usize {
    4
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum CommandKind {
    Cmd,
    WindowsPowerShell,
    PowerShell7,
    Bash,
    #[default]
    Sh,
    Custom,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum FailPolicy {
    #[default]
    Stop,
    Continue,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum ReusePolicy {
    #[default]
    Independent,
    ShareWithinRun,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
pub enum TaskState {
    #[default]
    Pending,
    Running,
    Success,
    Failed,
    Skipped,
    Cancelled,
}
impl TaskState {
    pub fn terminal(self) -> bool {
        !matches!(self, Self::Pending | Self::Running)
    }
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", content = "value")]
pub enum SshAuth {
    #[default]
    Agent,
    PrivateKeyFile(String),
    PasswordEnv(String),
    /// Secret is held by the native SSH session store, never in the workspace.
    Password,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SshConfig {
    pub config_id: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    pub host_key_sha256: String,
    #[serde(default = "four")]
    #[ts(skip)]
    pub max_concurrent: usize,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SshBinding {
    pub binding_id: String,
    pub name: String,
    pub env_name: String,
    pub config: SshConfig,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct InterpreterConfig {
    pub source: String,
    pub name: String,
    pub executable: String,
    pub command_args: String,
    pub script_args: String,
    pub syntax: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type")]
pub enum CommandSource {
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "script")]
    Script { path: String, arguments: String },
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct LocalCommandConfig {
    pub config_id: String,
    pub kind: CommandKind,
    pub command: String,
    pub cwd: Option<String>,
    pub interactive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub interpreter: Option<InterpreterConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub source: Option<CommandSource>,
    #[serde(
        default,
        rename = "inputPrompt",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(skip)]
    pub input_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub environment_set_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(skip)]
    pub execution_env: TextMap,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct RemoteCommandConfig {
    pub config_id: String,
    pub binding_id: String,
    pub kind: CommandKind,
    pub command: String,
    pub cwd: Option<String>,
    pub interactive: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub interpreter: Option<InterpreterConfig>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub source: Option<CommandSource>,
    #[serde(
        default,
        rename = "inputPrompt",
        skip_serializing_if = "Option::is_none"
    )]
    #[ts(skip)]
    pub input_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub environment_set_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(skip)]
    pub execution_env: TextMap,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TransferConfig {
    pub config_id: String,
    pub binding_id: String,
    pub local_path: String,
    pub remote_path: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "type", content = "config")]
pub enum StepBody {
    LocalCommand(LocalCommandConfig),
    RemoteCommand(RemoteCommandConfig),
    Upload(TransferConfig),
    Download(TransferConfig),
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TaskPolicy {
    pub timeout: u32,
    pub max_retries: u32,
    pub retry_delay: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct StepPolicy {
    pub timeout: u32,
    pub max_retries: u32,
    pub retry_delay: u32,
    pub reuse: ReusePolicy,
    pub fail_policy: FailPolicy,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct StepConfig {
    pub body: StepBody,
    pub policy: StepPolicy,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TaskConfig {
    pub body: StepBody,
    pub policy: TaskPolicy,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum TargetSelection {
    #[default]
    Inherit,
    Selected {
        #[serde(rename = "bindingIds")]
        binding_ids: Vec<String>,
    },
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
pub enum GroupMode {
    Sequence,
    ParallelAll,
    ParallelAny,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ExecutionGroup {
    pub id: String,
    pub name: String,
    pub mode: GroupMode,
    pub step_ids: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct StepExport {
    pub name: String,
    pub source: String,
    #[serde(default)]
    pub field: String,
    #[serde(default)]
    pub pattern: String,
    #[serde(default)]
    pub group: usize,
    #[serde(default)]
    pub trim: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct WorkStep {
    #[serde(default)]
    #[ts(skip)]
    pub exports: Vec<StepExport>,
    pub step_id: String,
    pub name: String,
    pub enabled: bool,
    pub depends_on: Vec<String>,
    pub step_config: StepConfig,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub targets: Option<TargetSelection>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct WorkFlow {
    pub flow_id: String,
    pub name: String,
    pub enable: bool,
    pub depends_on: Vec<String>,
    pub steps: Vec<WorkStep>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub groups: Option<Vec<ExecutionGroup>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub targets: Option<TargetSelection>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct EnvironmentSet {
    pub id: String,
    pub name: String,
    pub scope: String,
    #[serde(rename = "autoLoad")]
    pub auto_load: bool,
    pub values: TextMap,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct WorkProject {
    #[serde(default)]
    #[ts(skip)]
    pub project_group: String,
    #[serde(default)]
    #[ts(skip)]
    pub favorite: bool,
    pub project_id: String,
    pub name: String,
    pub description: String,
    pub root_dir: String,
    pub environment: String,
    pub variables: TextMap,
    pub flows: Vec<WorkFlow>,
    pub ssh_bindings: Vec<SshBinding>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(skip)]
    pub environment_sets: Vec<EnvironmentSet>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[ts(skip)]
    pub server_refs: TextMap,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Environment {
    pub name: String,
    pub protected: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct AppSettings {
    #[serde(default)]
    #[ts(skip)]
    pub project_groups: Vec<String>,
    pub max_concurrent: usize,
    pub environments: Vec<Environment>,
}
impl Default for AppSettings {
    fn default() -> Self {
        Self {
            project_groups: Vec::new(),
            max_concurrent: 4,
            environments: vec![
                Environment {
                    name: "开发环境".into(),
                    protected: false,
                },
                Environment {
                    name: "生产环境".into(),
                    protected: true,
                },
            ],
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Workspace {
    pub schema_version: u32,
    pub revision: u32,
    pub projects: Vec<WorkProject>,
    pub settings: AppSettings,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[ts(skip)]
    pub servers: Vec<SshBinding>,
}
impl Default for Workspace {
    fn default() -> Self {
        Self {
            schema_version: 1,
            revision: 0,
            projects: Vec::new(),
            servers: Vec::new(),
            settings: AppSettings::default(),
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "lowercase")]
pub enum GateMode {
    All,
    Any,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct DependencyGate {
    pub mode: GateMode,
    pub step_ids: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct LogicalStep {
    pub step_id: String,
    pub project_id: String,
    pub project_name: String,
    pub flow_id: String,
    pub flow_name: String,
    pub name: String,
    pub fail_policy: FailPolicy,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub source_step_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub binding_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub server_name: Option<String>,
    #[serde(default)]
    #[ts(skip)]
    pub scope_skipped: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub group_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub group_mode: Option<GroupMode>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct TaskResult {
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub started_at: String,
    pub finished_at: String,
    pub attempts: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct TaskUnit {
    pub unit_id: String,
    pub config: TaskConfig,
    pub source_steps: Vec<String>,
    pub unit_state: TaskState,
    pub result: Option<TaskResult>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, TS)]
pub struct ExecutionPlan {
    pub units: BTreeMap<String, TaskUnit>,
    pub work_to_task: TextMap,
    pub dependencies: BTreeMap<String, Vec<String>>,
    pub steps: BTreeMap<String, LogicalStep>,
    pub bindings: BTreeMap<String, SshBinding>,
    pub order: Vec<String>,
    pub projects: Vec<WorkProject>,
    #[serde(default)]
    #[ts(skip)]
    pub gates: BTreeMap<String, Vec<DependencyGate>>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum RunSelection {
    Projects {
        project_ids: Vec<String>,
    },
    Flows {
        project_id: String,
        flow_ids: Vec<String>,
        include_dependencies: bool,
    },
    Step {
        project_id: String,
        flow_id: String,
        step_id: String,
        include_dependencies: bool,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct RunPreview {
    pub preview_id: String,
    pub revision: u32,
    pub plan: ExecutionPlan,
    pub required_confirmations: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub selection: Option<RunSelection>,
    #[serde(default)]
    #[ts(skip)]
    pub draft: bool,
    #[serde(default)]
    #[ts(skip)]
    pub replay: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(skip)]
    pub concurrency: Option<usize>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub enum LogStream {
    System,
    Stdout,
    Stderr,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct LogEntry {
    pub timestamp: String,
    pub task_id: Option<String>,
    pub stream: LogStream,
    pub text: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(tag = "type", content = "data")]
pub enum RunEvent {
    TaskState {
        task_id: String,
        state: TaskState,
    },
    StepState {
        step_id: String,
        state: TaskState,
        reason: Option<String>,
    },
    Attempt {
        task_id: String,
        attempt: u32,
    },
    Log(LogEntry),
    Finished {
        run_id: String,
        state: TaskState,
    },
    Error {
        message: String,
    },
    Progress {
        task_id: String,
        percent: f64,
    },
    Prompt {
        task_id: String,
        message: String,
        password: bool,
        waiting: bool,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct RunResult {
    pub run_id: String,
    pub state: TaskState,
    pub started_at: String,
    pub finished_at: String,
    pub tasks: BTreeMap<String, TaskUnit>,
    pub steps: BTreeMap<String, TaskState>,
    pub step_reasons: TextMap,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize, TS)]
pub struct HistoryUi {
    pub progress: BTreeMap<String, f64>,
    pub selection: Option<RunSelection>,
    #[serde(default)]
    pub prompts: BTreeMap<String, InputPrompt>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct InputPrompt {
    pub message: String,
    pub password: bool,
    pub waiting: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct RunHistory {
    pub schema_version: u32,
    pub plan: ExecutionPlan,
    pub result: RunResult,
    pub logs: Vec<LogEntry>,
    #[serde(default)]
    #[ts(skip)]
    pub ui: HistoryUi,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct HistorySummary {
    pub run_id: String,
    pub project_names: Vec<String>,
    pub environments: Vec<String>,
    pub flow_names: Vec<String>,
    pub state: TaskState,
    pub started_at: String,
    pub finished_at: String,
    pub step_count: usize,
    pub task_count: usize,
}
impl RunHistory {
    pub fn summary(&self) -> HistorySummary {
        HistorySummary {
            run_id: self.result.run_id.clone(),
            project_names: self.plan.projects.iter().map(|p| p.name.clone()).collect(),
            environments: self
                .plan
                .projects
                .iter()
                .map(|p| p.environment.clone())
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect(),
            flow_names: self
                .plan
                .steps
                .values()
                .map(|s| s.flow_name.clone())
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect(),
            state: self.result.state,
            started_at: self.result.started_at.clone(),
            finished_at: self.result.finished_at.clone(),
            step_count: self.plan.steps.len(),
            task_count: self.plan.units.len(),
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct SessionInfo {
    pub kind: CommandKind,
    pub executable: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct Bootstrap {
    pub workspace: Workspace,
    pub data_dir: String,
    pub shells: Vec<SessionInfo>,
    pub histories: Vec<HistorySummary>,
    pub warnings: Vec<String>,
    pub active_run_id: Option<String>,
    #[serde(default)]
    pub active_run_ids: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
pub struct TemplateInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
}
