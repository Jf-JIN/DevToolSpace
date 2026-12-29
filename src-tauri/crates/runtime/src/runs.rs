use crate::session::Input;
use dts_core::*;
use std::{
    collections::BTreeMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::sync::{Notify, mpsc, oneshot};
use tokio_util::sync::CancellationToken;
pub type Listener = Arc<dyn Fn(RunEvent) + Send + Sync>;
pub struct Run {
    /// Ephemeral values are isolated by run and logical target instance.
    pub exports: Mutex<BTreeMap<String, TextMap>>,
    pub history: Mutex<RunHistory>,
    pub cancel: CancellationToken,
    task_cancels: BTreeMap<String, CancellationToken>,
    pub changed: Notify,
    pub inputs: Mutex<BTreeMap<String, mpsc::Sender<Input>>>,
    listener: Mutex<Listener>,
    done: AtomicBool,
    notify: Notify,
}
impl Run {
    pub fn new(preview: RunPreview, listener: Listener) -> Self {
        let at = now();
        let id = id();
        let plan = preview.plan;
        let cancel = CancellationToken::new();
        let task_cancels = plan
            .units
            .keys()
            .map(|id| (id.clone(), cancel.child_token()))
            .collect();
        let history = RunHistory {
            schema_version: 1,
            result: RunResult {
                run_id: id,
                state: TaskState::Running,
                started_at: at.clone(),
                finished_at: at,
                tasks: plan.units.clone(),
                steps: plan
                    .order
                    .iter()
                    .map(|id| (id.clone(), TaskState::Pending))
                    .collect(),
                step_reasons: TextMap::new(),
            },
            plan,
            logs: Vec::new(),
            ui: HistoryUi {
                progress: BTreeMap::new(),
                selection: preview.selection,
                prompts: BTreeMap::new(),
            },
        };
        Self {
            exports: Mutex::new(BTreeMap::new()),
            history: Mutex::new(history),
            cancel,
            task_cancels,
            changed: Notify::new(),
            inputs: Mutex::new(BTreeMap::new()),
            listener: Mutex::new(listener),
            done: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }
    pub fn snapshot(&self) -> RunHistory {
        self.history
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
    pub fn task_cancel(&self, id: &str) -> CancellationToken {
        self.task_cancels[id].clone()
    }
    pub fn cancel_unused_tasks(&self) {
        let h = self.history.lock().unwrap_or_else(|e| e.into_inner());
        self.cancel_unused_in(&h);
    }
    fn cancel_unused_in(&self, h: &RunHistory) {
        for (id, task) in &h.result.tasks {
            if !task.unit_state.terminal()
                && task
                    .source_steps
                    .iter()
                    .any(|step| h.result.steps[step] == TaskState::Cancelled)
                && task
                    .source_steps
                    .iter()
                    .all(|step| h.result.steps[step].terminal())
            {
                self.task_cancels[id].cancel();
            }
        }
    }
    pub fn cancel_scope(&self, project_id: &str, flow_id: Option<&str>) -> Result<(), String> {
        let ids = {
            let mut h = self.history.lock().unwrap_or_else(|e| e.into_inner());
            let project = h
                .plan
                .projects
                .iter()
                .find(|p| p.project_id == project_id)
                .ok_or("此轮运行中没有该项目")?;
            if flow_id.is_some_and(|id| !project.flows.iter().any(|f| f.flow_id == id)) {
                return Err("此项目中没有该流程".into());
            }
            let ids: Vec<_> = h
                .plan
                .steps
                .iter()
                .filter(|(_, s)| {
                    s.project_id == project_id && flow_id.is_none_or(|id| s.flow_id == id)
                })
                .map(|(id, _)| id.clone())
                .filter(|id| !h.result.steps[id].terminal())
                .collect();
            if ids.is_empty() {
                return Err("所选范围已结束, 无需停止".into());
            }
            for id in &ids {
                h.result.steps.insert(id.clone(), TaskState::Cancelled);
            }
            self.cancel_unused_in(&h);
            ids
        };
        for id in ids {
            self.event(RunEvent::StepState {
                step_id: id,
                state: TaskState::Cancelled,
                reason: Some("用户停止了此项目或流程".into()),
            });
        }
        self.cancel_unused_tasks();
        self.changed.notify_one();
        Ok(())
    }
    pub fn id(&self) -> String {
        self.history
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .result
            .run_id
            .clone()
    }
    pub fn is_done(&self) -> bool {
        self.done.load(Ordering::Acquire)
    }
    pub fn attach(&self, listener: Listener) {
        *self.listener.lock().unwrap_or_else(|e| e.into_inner()) = listener;
    }
    pub fn event(&self, event: RunEvent) {
        {
            let mut h = self.history.lock().unwrap_or_else(|e| e.into_inner());
            if let RunEvent::StepState { step_id, state, .. } = &event {
                if h.result.steps.get(step_id) == Some(&TaskState::Cancelled)
                    && *state != TaskState::Cancelled
                {
                    return;
                }
            }
            match &event {
                RunEvent::TaskState { task_id, state } => {
                    if let Some(t) = h.result.tasks.get_mut(task_id) {
                        t.unit_state = *state;
                    }
                }
                RunEvent::StepState {
                    step_id,
                    state,
                    reason,
                } => {
                    h.result.steps.insert(step_id.clone(), *state);
                    if let Some(reason) = reason {
                        h.result
                            .step_reasons
                            .insert(step_id.clone(), reason.clone());
                    }
                }
                RunEvent::Progress { task_id, percent } => {
                    h.ui.progress.insert(task_id.clone(), *percent);
                }
                RunEvent::Prompt {
                    task_id,
                    message,
                    password,
                    waiting,
                } => {
                    h.ui.prompts.insert(
                        task_id.clone(),
                        InputPrompt {
                            message: message.clone(),
                            password: *password,
                            waiting: *waiting,
                        },
                    );
                }
                RunEvent::Log(entry) => {
                    h.logs.push(entry.clone());
                    let mut bytes = h.logs.iter().map(|l| l.text.len()).sum::<usize>();
                    while bytes > 2 * 1024 * 1024 || h.logs.len() > 5000 {
                        bytes -= h.logs.remove(0).text.len();
                    }
                }
                _ => {}
            }
        }
        let listener = self
            .listener
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        listener(event);
    }
    pub fn log(&self, task: Option<&str>, stream: LogStream, text: impl Into<String>) {
        self.event(RunEvent::Log(LogEntry {
            timestamp: now(),
            task_id: task.map(str::to_string),
            stream,
            text: text.into(),
        }));
    }
    pub fn result(&self, task: &str, result: TaskResult) {
        if let Some(t) = self
            .history
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .result
            .tasks
            .get_mut(task)
        {
            t.result = Some(result);
        }
    }
    pub fn settle(&self, state: TaskState) {
        let mut h = self.history.lock().unwrap_or_else(|e| e.into_inner());
        h.result.state = state;
        h.result.finished_at = now();
    }
    pub fn finish(&self) {
        self.done.store(true, Ordering::Release);
        self.notify.notify_waiters();
        let h = self.snapshot();
        self.event(RunEvent::Finished {
            run_id: h.result.run_id,
            state: h.result.state,
        });
    }
    pub async fn wait(&self) {
        while !self.is_done() {
            let notified = self.notify.notified();
            if self.is_done() {
                break;
            }
            notified.await;
        }
    }
    pub async fn input(
        &self,
        task: &str,
        line: Option<String>,
        hidden: bool,
    ) -> Result<(), String> {
        if self
            .task_cancels
            .get(task)
            .is_some_and(|token| token.is_cancelled())
        {
            return Err("当前任务已停止".into());
        }
        if let Some(line) = &line {
            if line.chars().count() > 4096 || line.contains(['\n', '\r', '\0']) {
                return Err("每次发送一行内容, 最多 4096 个字符".into());
            }
        }
        let sender = self
            .inputs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(task)
            .cloned()
            .ok_or("当前步骤没有可用的输入通道")?;
        let (reply, received) = oneshot::channel();
        sender
            .send(Input {
                line,
                hidden,
                reply,
            })
            .await
            .map_err(|_| "输入通道已关闭")?;
        tokio::time::timeout(Duration::from_secs(8), received)
            .await
            .map_err(|_| "发送输入超时")?
            .map_err(|_| "输入通道已关闭")?
    }
}
#[derive(Default)]
pub struct Registry {
    runs: Mutex<Vec<Arc<Run>>>,
}
impl Registry {
    pub fn start(&self, preview: RunPreview, listener: Listener) -> Result<Arc<Run>, String> {
        let mut runs = self.runs.lock().unwrap_or_else(|e| e.into_inner());
        if runs.iter().filter(|r| !r.is_done()).count() >= 64 {
            return Err("同时运行数已达 64, 请结束部分运行后重试".into());
        }
        let run = Arc::new(Run::new(preview, listener));
        runs.push(run.clone());
        if runs.len() > 96 {
            if let Some(index) = runs.iter().position(|r| r.is_done()) {
                runs.remove(index);
            }
        }
        Ok(run)
    }
    pub fn get(&self, id: &str) -> Option<Arc<Run>> {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|r| r.id() == id)
            .cloned()
    }
    pub fn active(&self) -> Option<Arc<Run>> {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|r| !r.is_done())
            .cloned()
    }
    pub fn active_ids(&self) -> Vec<String> {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|r| !r.is_done())
            .map(|r| r.id())
            .collect()
    }
    pub fn remove(&self, id: &str) {
        self.runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|r| r.id() != id || !r.is_done());
    }
    pub fn clear(&self, remove: bool) {
        let mut runs = self.runs.lock().unwrap_or_else(|e| e.into_inner());
        if remove {
            runs.retain(|r| !r.is_done());
        } else {
            for r in runs.iter() {
                r.history
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .logs
                    .clear();
            }
        }
    }
    pub fn cancel_all(&self) {
        for r in self.runs.lock().unwrap_or_else(|e| e.into_inner()).iter() {
            if !r.is_done() {
                r.cancel.cancel();
            }
        }
    }
}
