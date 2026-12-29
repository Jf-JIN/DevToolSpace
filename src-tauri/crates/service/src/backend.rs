use dts_core::*;
use runtime::{Listener, Registry};
use std::{
    collections::BTreeMap,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use storage::Store;
use tokio::sync::Mutex;
pub struct Backend {
    pub store: Store,
    pub pool: Arc<transport::Pool>,
    pub runs: Registry,
    pub limit: Arc<runtime::limit::Limit>,
    previews: Mutex<BTreeMap<String, (Instant, RunPreview)>>,
    operation: Mutex<()>,
    initialized: AtomicBool,
}
impl Backend {
    pub fn new(locator: storage::Locator) -> Self {
        Self {
            store: Store::new(locator),
            pool: Arc::new(transport::Pool::default()),
            runs: Registry::default(),
            limit: runtime::limit::Limit::new(3),
            previews: Mutex::new(BTreeMap::new()),
            operation: Mutex::new(()),
            initialized: AtomicBool::new(false),
        }
    }
    pub async fn bootstrap(&self) -> Result<Bootstrap, String> {
        let _operation = self.operation.lock().await;
        let mut warnings = Vec::new();
        if !self.initialized.load(Ordering::Acquire) {
            let store = self.store.clone();
            warnings = tokio::task::spawn_blocking(move || store.recover())
                .await
                .map_err(|e| e.to_string())??;
            self.initialized.store(true, Ordering::Release);
        }
        let store = self.store.clone();
        let (workspace, histories, data_dir) =
            tokio::task::spawn_blocking(move || -> Result<_, String> {
                Ok((
                    store.load_workspace()?,
                    store.histories()?.iter().map(RunHistory::summary).collect(),
                    store.paths()?.0.to_string_lossy().to_string(),
                ))
            })
            .await
            .map_err(|e| e.to_string())??;
        let shells = [
            CommandKind::Cmd,
            CommandKind::WindowsPowerShell,
            CommandKind::PowerShell7,
            CommandKind::Bash,
            CommandKind::Sh,
        ]
        .into_iter()
        .filter_map(|kind| {
            executor::local::executable(&kind)
                .ok()
                .map(|path| SessionInfo {
                    kind,
                    executable: path.to_string_lossy().into(),
                })
        })
        .collect();
        Ok(Bootstrap {
            workspace,
            data_dir,
            shells,
            histories,
            warnings,
            active_run_id: self.runs.active().map(|r| r.id()),
            active_run_ids: self.runs.active_ids(),
        })
    }
    pub async fn save(&self, workspace: Workspace) -> Result<Workspace, String> {
        let _operation = self.operation.lock().await;
        let store = self.store.clone();
        let saved = tokio::task::spawn_blocking(move || store.save_workspace(workspace))
            .await
            .map_err(|e| e.to_string())??;
        self.previews.lock().await.clear();
        self.limit.set(saved.settings.max_concurrent);
        Ok(saved)
    }
    pub async fn preview(
        &self,
        draft: Option<Workspace>,
        selection: RunSelection,
        dirty: bool,
    ) -> Result<RunPreview, String> {
        let store = self.store.clone();
        let selected = selection.clone();
        let preview = tokio::task::spawn_blocking(move || -> Result<_, String> {
            let saved = store.load_workspace()?;
            let workspace = draft.unwrap_or_else(|| saved.clone());
            if workspace.revision != saved.revision {
                return Err("配置版本已变化, 请重新加载执行预览".into());
            }
            let plan = workflow::build_plan(&workspace, &selected)?;
            let required_confirmations = plan
                .projects
                .iter()
                .filter(|p| {
                    workspace
                        .settings
                        .environments
                        .iter()
                        .any(|e| e.name == p.environment && e.protected)
                })
                .map(|p| p.environment.clone())
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect();
            Ok(RunPreview {
                preview_id: id(),
                revision: saved.revision,
                plan,
                required_confirmations,
                selection: Some(selected),
                draft: dirty,
                replay: false,
                concurrency: Some(workspace.settings.max_concurrent),
            })
        })
        .await
        .map_err(|e| e.to_string())??;
        self.remember_preview(preview).await
    }
    async fn remember_preview(&self, preview: RunPreview) -> Result<RunPreview, String> {
        let mut previews = self.previews.lock().await;
        previews.retain(|_, (time, _)| time.elapsed() < Duration::from_secs(600));
        if previews.len() >= 64 {
            previews.clear();
        }
        previews.insert(
            preview.preview_id.clone(),
            (Instant::now(), preview.clone()),
        );
        Ok(preview)
    }
    pub async fn preview_snapshot(&self, snapshot: ExecutionPlan) -> Result<RunPreview, String> {
        let store = self.store.clone();
        let preview = tokio::task::spawn_blocking(move || -> Result<_, String> {
            let saved = store.load_workspace()?;
            let mut workspace = saved.clone();
            workspace.projects = snapshot.projects;
            for p in &workspace.projects {
                if !workspace
                    .settings
                    .environments
                    .iter()
                    .any(|e| e.name == p.environment)
                {
                    workspace.settings.environments.push(Environment {
                        name: p.environment.clone(),
                        protected: true,
                    });
                }
            }
            let plan = workflow::build_plan(
                &workspace,
                &RunSelection::Projects {
                    project_ids: workspace
                        .projects
                        .iter()
                        .map(|p| p.project_id.clone())
                        .collect(),
                },
            )?;
            let required_confirmations = plan
                .projects
                .iter()
                .filter(|p| {
                    !saved
                        .settings
                        .environments
                        .iter()
                        .any(|e| e.name == p.environment && !e.protected)
                })
                .map(|p| p.environment.clone())
                .collect::<std::collections::BTreeSet<_>>()
                .into_iter()
                .collect();
            Ok(RunPreview {
                preview_id: id(),
                revision: saved.revision,
                plan,
                required_confirmations,
                selection: None,
                draft: false,
                replay: true,
                concurrency: Some(saved.settings.max_concurrent),
            })
        })
        .await
        .map_err(|e| e.to_string())??;
        self.remember_preview(preview).await
    }
    pub async fn start(
        self: &Arc<Self>,
        preview_id: String,
        confirmations: Vec<String>,
        listener: Listener,
    ) -> Result<String, String> {
        let _operation = self.operation.lock().await;
        let preview = self
            .previews
            .lock()
            .await
            .get(&preview_id)
            .cloned()
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(600))
            .map(|(_, p)| p)
            .ok_or("执行预览已过期, 请重新预览")?;
        let store = self.store.clone();
        let current = tokio::task::spawn_blocking(move || store.load_workspace())
            .await
            .map_err(|e| e.to_string())??;
        if current.revision != preview.revision {
            return Err("配置版本已变化, 请重新预览".into());
        }
        if preview
            .required_confirmations
            .iter()
            .any(|env| !confirmations.contains(env))
        {
            return Err("请输入完整的受保护环境名称确认".into());
        }
        self.limit.set(current.settings.max_concurrent);
        let run = self.runs.start(preview, listener)?;
        let id = run.id();
        let store = self.store.clone();
        let run_id = id.clone();
        let lease = match tokio::task::spawn_blocking(move || store.lease(&run_id))
            .await
            .map_err(|e| e.to_string())?
        {
            Ok(lease) => lease,
            Err(error) => {
                run.settle(TaskState::Failed);
                run.finish();
                return Err(error);
            }
        };
        self.previews.lock().await.remove(&preview_id);
        let backend = self.clone();
        tokio::spawn(async move {
            let initial = run.snapshot();
            let store = backend.store.clone();
            if let Err(error) = tokio::task::spawn_blocking(move || store.remember(&initial))
                .await
                .unwrap_or_else(|e| Err(e.to_string()))
            {
                run.event(RunEvent::Error {
                    message: format!("无法保存运行初始记录: {error}"),
                });
                run.settle(TaskState::Failed);
                release_run_lock(&run, lease).await;
                run.finish();
                return;
            }
            let work = scheduler::execute(run.clone(), backend.pool.clone(), backend.limit.clone());
            tokio::pin!(work);
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            interval.tick().await;
            let result = loop {
                tokio::select! {result=&mut work=>break result,_=interval.tick()=>{let snapshot=run.snapshot();let store=backend.store.clone();if let Err(error)=tokio::task::spawn_blocking(move||store.remember(&snapshot)).await.unwrap_or_else(|e|Err(e.to_string())){run.event(RunEvent::Error{message:format!("历史保存失败: {error}")});}}}
            };
            if let Err(error) = result {
                run.cancel.cancel();
                let h = run.snapshot();
                for (id, state) in h.result.steps {
                    if !state.terminal() {
                        run.event(RunEvent::StepState {
                            step_id: id,
                            state: TaskState::Failed,
                            reason: Some(error.clone()),
                        });
                    }
                }
                run.event(RunEvent::Error { message: error });
                run.settle(TaskState::Failed);
            }
            let snapshot = run.snapshot();
            let store = backend.store.clone();
            if let Err(error) = tokio::task::spawn_blocking(move || store.remember(&snapshot))
                .await
                .unwrap_or_else(|e| Err(e.to_string()))
            {
                run.event(RunEvent::Error {
                    message: format!("运行已结束但历史保存失败: {error}"),
                });
            }
            release_run_lock(&run, lease).await;
            run.finish();
        });
        Ok(id)
    }
    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let run = self
            .runs
            .get(id)
            .filter(|r| !r.is_done())
            .ok_or("运行已结束或不属于当前应用实例")?;
        run.cancel.cancel();
        Ok(())
    }
    pub fn cancel_scope(
        &self,
        id: &str,
        project_id: &str,
        flow_id: Option<&str>,
    ) -> Result<(), String> {
        self.runs
            .get(id)
            .filter(|r| !r.is_done())
            .ok_or("运行已结束或不属于当前应用实例")?
            .cancel_scope(project_id, flow_id)
    }
    pub async fn history(&self, id: String) -> Result<RunHistory, String> {
        if let Some(run) = self.runs.get(&id) {
            return Ok(run.snapshot());
        }
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || store.history(&id))
            .await
            .map_err(|e| e.to_string())?
    }
    pub async fn histories(&self) -> Result<Vec<HistorySummary>, String> {
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || {
            store
                .histories()
                .map(|h| h.iter().map(RunHistory::summary).collect())
        })
        .await
        .map_err(|e| e.to_string())?
    }
    pub async fn delete_history(&self, id: String) -> Result<(), String> {
        let _operation = self.operation.lock().await;
        if self.runs.get(&id).is_some_and(|run| !run.is_done()) {
            return Err("该记录仍在执行, 暂不能删除".into());
        }
        let store = self.store.clone();
        let target = id.clone();
        tokio::task::spawn_blocking(move || store.delete_history(&target))
            .await
            .map_err(|e| e.to_string())??;
        self.runs.remove(&id);
        Ok(())
    }
    pub async fn cleanup(&self, remove: bool) -> Result<(), String> {
        let _operation = self.operation.lock().await;
        if self.busy() {
            return Err("请先结束当前执行".into());
        }
        let store = self.store.clone();
        tokio::task::spawn_blocking(move || store.cleanup(remove))
            .await
            .map_err(|e| e.to_string())??;
        self.runs.clear(remove);
        Ok(())
    }
    pub fn busy(&self) -> bool {
        self.runs.active().is_some()
    }
    pub async fn storage_transition(&self) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
        let guard = self.operation.lock().await;
        if self.busy() {
            return Err("运行期间不能更改存储位置".into());
        }
        Ok(guard)
    }
    pub async fn shutdown(&self) {
        self.runs.cancel_all();
        let _ = tokio::time::timeout(Duration::from_secs(6), async {
            for id in self.runs.active_ids() {
                if let Some(run) = self.runs.get(&id) {
                    run.wait().await;
                }
            }
        })
        .await;
        let _ = tokio::time::timeout(Duration::from_secs(2), self.pool.disconnect()).await;
    }
}
async fn release_run_lock(run: &runtime::Run, lease: storage::RunLease) {
    if let Err(error) = tokio::task::spawn_blocking(move || lease.release())
        .await
        .unwrap_or_else(|e| Err(e.to_string()))
    {
        run.event(RunEvent::Error {
            message: format!("运行已结束但锁文件清理失败: {error}"),
        });
    }
}
