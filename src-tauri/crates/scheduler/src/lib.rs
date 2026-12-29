use dts_core::*;
use runtime::{Run, session::*};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{sync::mpsc, task::JoinSet};
use tokio_util::sync::CancellationToken;
use workflow::GateState;

async fn body(
    run: &Arc<Run>,
    pool: &Arc<transport::Pool>,
    body: &StepBody,
    timeout: u32,
    input: mpsc::Receiver<Input>,
    cancel: CancellationToken,
    emit: Emit,
    secrets: Secrets,
) -> Result<Outcome, String> {
    match body {
        StepBody::LocalCommand(config) => {
            let prepared = executor::local::prepare(config, timeout)?;
            executor::run_process(prepared.spec.clone(), input, cancel, emit, secrets).await
        }
        StepBody::RemoteCommand(config) => {
            let binding = run
                .history
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .plan
                .bindings
                .get(&config.binding_id)
                .cloned()
                .ok_or("目标服务器已不存在")?;
            transport::command::execute(
                pool,
                binding.config,
                transport::command::command_line(config)?,
                config.interactive,
                config.input_prompt.as_deref() == Some("password"),
                timeout,
                input,
                cancel,
                emit,
                secrets,
            )
            .await
        }
        StepBody::Upload(config) | StepBody::Download(config) => {
            let binding = run
                .history
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .plan
                .bindings
                .get(&config.binding_id)
                .cloned()
                .ok_or("目标服务器已不存在")?;
            transport::transfer::execute(
                pool,
                binding.config,
                config,
                matches!(body, StepBody::Upload(_)),
                timeout,
                cancel,
                emit,
            )
            .await
        }
    }
}
async fn perform(
    run: Arc<Run>,
    pool: Arc<transport::Pool>,
    task_id: String,
) -> (String, TaskState) {
    let task = run
        .history
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .result
        .tasks[&task_id]
        .clone();
    let task_cancel = run.task_cancel(&task_id);
    let prepared = {
        let history = run.history.lock().unwrap_or_else(|e| e.into_inner());
        let values = run.exports.lock().unwrap_or_else(|e| e.into_inner());
        workflow::outputs::resolve_body(
            &task.config.body,
            &history.plan,
            &task.source_steps[0],
            &values,
        )
    };
    let started = now();
    let mut attempt = 0;
    let state = loop {
        if task_cancel.is_cancelled() {
            break TaskState::Cancelled;
        }
        attempt += 1;
        run.event(RunEvent::Attempt {
            task_id: task_id.clone(),
            attempt,
        });
        run.event(RunEvent::Progress {
            task_id: task_id.clone(),
            percent: 0.0,
        });
        run.log(
            Some(&task_id),
            LogStream::System,
            format!("第 {attempt} 次尝试\n"),
        );
        let sender = run.clone();
        let tid = task_id.clone();
        let stdout = Arc::new(Mutex::new((String::new(), false)));
        let capture = stdout.clone();
        let emit: Emit = Arc::new(move |output| match output {
            Output::Text(stream, text) => {
                if matches!(stream, LogStream::Stdout) {
                    let mut buffer = capture.lock().unwrap_or_else(|e| e.into_inner());
                    if buffer.0.len() + text.len() <= 1024 * 1024 {
                        buffer.0.push_str(&text);
                    } else {
                        buffer.1 = true;
                    }
                }
                sender.log(Some(&tid), stream, text)
            }
            Output::Progress(percent) => sender.event(RunEvent::Progress {
                task_id: tid.clone(),
                percent,
            }),
            Output::Prompt {
                message,
                password,
                waiting,
            } => sender.event(RunEvent::Prompt {
                task_id: tid.clone(),
                message,
                password,
                waiting,
            }),
        });
        let (tx, rx) = mpsc::channel(16);
        run.inputs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(task_id.clone(), tx);
        let cancel = task_cancel.child_token();
        let secrets = Arc::new(Mutex::new(Vec::new()));
        let work = async {
            body(
                &run,
                &pool,
                prepared.as_ref().map_err(Clone::clone)?,
                task.config.policy.timeout,
                rx,
                cancel.clone(),
                emit,
                secrets,
            )
            .await
        };
        tokio::pin!(work);
        let mut outcome = tokio::select! {
            result=&mut work=>result.unwrap_or_else(|e|Outcome{exit_code:None,error:Some(e),cancelled:false}),
            _=task_cancel.cancelled()=>{cancel.cancel();let _=tokio::time::timeout(Duration::from_secs(3),&mut work).await;Outcome{exit_code:None,error:Some("用户取消了任务".into()),cancelled:true}},
            _=deadline(Duration::from_secs(task.config.policy.timeout.into()))=>{cancel.cancel();let _=tokio::time::timeout(Duration::from_secs(3),&mut work).await;Outcome{exit_code:None,error:Some(format!("任务超过 {} 秒",task.config.policy.timeout)),cancelled:false}},
        };
        if outcome.success() {
            let exported = (|| -> Result<(), String> {
                let history = run.history.lock().unwrap_or_else(|e| e.into_inner());
                let buffer = stdout.lock().unwrap_or_else(|e| e.into_inner());
                let mut values = run.exports.lock().unwrap_or_else(|e| e.into_inner());
                for instance in &task.source_steps {
                    let logical = &history.plan.steps[instance];
                    let source = history
                        .plan
                        .projects
                        .iter()
                        .flat_map(|p| &p.flows)
                        .flat_map(|f| &f.steps)
                        .find(|s| Some(s.step_id.as_str()) == logical.source_step_id.as_deref())
                        .ok_or("导出步骤定义已不存在")?;
                    let result = workflow::outputs::extract(
                        &source.exports,
                        prepared.as_ref().map_err(Clone::clone)?,
                        &buffer.0,
                        buffer.1,
                    )?;
                    values.insert(instance.clone(), result);
                    if values
                        .values()
                        .flat_map(|map| map.values())
                        .map(String::len)
                        .sum::<usize>()
                        > 16 * 1024 * 1024
                    {
                        values.remove(instance);
                        return Err("本轮步骤导出总计超过 16 MiB".into());
                    }
                }
                Ok(())
            })();
            if let Err(error) = exported {
                outcome.error = Some(error);
                outcome.exit_code = None;
            }
        }
        run.inputs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&task_id);
        run.result(
            &task_id,
            TaskResult {
                exit_code: outcome.exit_code,
                error: outcome.error.clone(),
                started_at: started.clone(),
                finished_at: now(),
                attempts: attempt,
            },
        );
        if outcome.cancelled || task_cancel.is_cancelled() {
            break TaskState::Cancelled;
        }
        if outcome.success() {
            run.event(RunEvent::Progress {
                task_id: task_id.clone(),
                percent: 100.0,
            });
            break TaskState::Success;
        }
        run.log(
            Some(&task_id),
            LogStream::Stderr,
            format!("{}\n", outcome.error.unwrap_or("任务未成功完成".into())),
        );
        if attempt > task.config.policy.max_retries {
            break TaskState::Failed;
        }
        run.log(
            Some(&task_id),
            LogStream::System,
            format!("将在 {} 秒后重试\n", task.config.policy.retry_delay),
        );
        tokio::select! {_ = task_cancel.cancelled()=>break TaskState::Cancelled,_=tokio::time::sleep(Duration::from_secs(task.config.policy.retry_delay.into()))=>{}}
    };
    (task_id, state)
}
pub async fn execute(
    run: Arc<Run>,
    pool: Arc<transport::Pool>,
    limit: Arc<runtime::limit::Limit>,
) -> Result<(), String> {
    let plan = run
        .history
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .plan
        .clone();
    let mut workers = JoinSet::new();
    let mut joins = BTreeMap::new();
    run.log(None, LogStream::System, "开始执行\n");
    loop {
        if run.cancel.is_cancelled() {
            while let Some(result) = workers.join_next().await {
                if let Ok((id, state)) = result {
                    run.event(RunEvent::TaskState { task_id: id, state });
                }
            }
            let h = run.snapshot();
            for (id, state) in &h.result.steps {
                if !state.terminal() {
                    run.event(RunEvent::StepState {
                        step_id: id.clone(),
                        state: TaskState::Cancelled,
                        reason: Some("用户取消了本次运行".into()),
                    });
                }
            }
            for (id, task) in &h.result.tasks {
                if !task.unit_state.terminal() {
                    run.event(RunEvent::TaskState {
                        task_id: id.clone(),
                        state: TaskState::Cancelled,
                    });
                }
            }
            break;
        }
        let mut changed = false;
        for id in &plan.order {
            let (step_state, gate, task_id, task_state, error) = {
                let h = run.history.lock().unwrap_or_else(|e| e.into_inner());
                if h.result.steps[id].terminal() {
                    continue;
                }
                let task = &h.result.tasks[&plan.work_to_task[id]];
                (
                    h.result.steps[id],
                    workflow::gate_state(&plan, id, &h.result.steps),
                    task.unit_id.clone(),
                    task.unit_state,
                    task.result.as_ref().and_then(|r| r.error.clone()),
                )
            };
            match gate {
                GateState::Waiting => continue,
                GateState::Blocked => {
                    run.event(RunEvent::StepState {
                        step_id: id.clone(),
                        state: TaskState::Skipped,
                        reason: Some("前置执行组或步骤未能完成".into()),
                    });
                    changed = true;
                    continue;
                }
                GateState::Ready => {}
            }
            if plan.steps[id].scope_skipped {
                run.event(RunEvent::StepState {
                    step_id: id.clone(),
                    state: TaskState::Skipped,
                    reason: Some("此步骤未选择当前服务器".into()),
                });
                changed = true;
                continue;
            }
            if task_state.terminal() {
                run.event(RunEvent::StepState {
                    step_id: id.clone(),
                    state: task_state,
                    reason: error,
                });
                changed = true;
                continue;
            }
            if task_state == TaskState::Running {
                if step_state == TaskState::Pending {
                    run.event(RunEvent::StepState {
                        step_id: id.clone(),
                        state: TaskState::Running,
                        reason: None,
                    });
                    changed = true;
                }
                continue;
            }
            if workers.len() >= 32 || joins.values().any(|queued| queued == &task_id) {
                continue;
            }
            let run_worker = run.clone();
            let pool_worker = pool.clone();
            let task_worker = task_id.clone();
            let limit_worker = limit.clone();
            let handle = workers.spawn(async move {
                let scoped_cancel = run_worker.task_cancel(&task_worker);
                let permit = tokio::select! { biased; _ = scoped_cancel.cancelled() => return (task_worker,TaskState::Cancelled), permit = limit_worker.acquire() => permit };
                run_worker.event(RunEvent::TaskState { task_id: task_worker.clone(), state: TaskState::Running });
                let owners: Vec<String> = {
                    let h = run_worker.history.lock().unwrap_or_else(|e| e.into_inner());
                    h.result.tasks[&task_worker].source_steps.iter().filter(|id| h.result.steps[*id] == TaskState::Pending && workflow::gate_state(&h.plan, id, &h.result.steps) == GateState::Ready).cloned().collect()
                };
                for step_id in owners { run_worker.event(RunEvent::StepState { step_id, state: TaskState::Running, reason: None }); }
                let result = perform(run_worker.clone(), pool_worker, task_worker).await;
                run_worker.event(RunEvent::TaskState { task_id: result.0.clone(), state: result.1 });
                drop(permit); result
            });
            joins.insert(handle.id(), task_id);
            changed = true;
        }
        run.cancel_unused_tasks();
        if run
            .history
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .result
            .steps
            .values()
            .all(|s| s.terminal())
            && workers.is_empty()
        {
            break;
        }
        if !workers.is_empty() {
            let joined = tokio::select! { result = workers.join_next() => result, _ = run.changed.notified() => continue };
            match joined {
                Some(Ok((id, state))) => {
                    run.event(RunEvent::TaskState { task_id: id, state });
                }
                Some(Err(error)) => {
                    let id = joins.get(&error.id()).cloned().unwrap_or_default();
                    run.result(
                        &id,
                        TaskResult {
                            exit_code: None,
                            error: Some(format!("执行器异常: {error}")),
                            started_at: now(),
                            finished_at: now(),
                            attempts: 0,
                        },
                    );
                    run.event(RunEvent::TaskState {
                        task_id: id,
                        state: TaskState::Failed,
                    });
                }
                None => {}
            }
        } else if !changed {
            return Err("执行计划无法继续, 请检查依赖关系".into());
        }
    }
    let history = run.snapshot();
    for (id, task) in &history.result.tasks {
        if task.unit_state == TaskState::Pending {
            run.event(RunEvent::TaskState {
                task_id: id.clone(),
                state: if run.task_cancel(id).is_cancelled() {
                    TaskState::Cancelled
                } else {
                    TaskState::Skipped
                },
            });
        }
    }
    let state = if run.cancel.is_cancelled() {
        TaskState::Cancelled
    } else if history
        .result
        .steps
        .values()
        .any(|state| *state == TaskState::Cancelled)
        && !history
            .result
            .steps
            .values()
            .any(|state| *state == TaskState::Failed)
    {
        TaskState::Cancelled
    } else if history.result.steps.iter().any(|(id, state)| {
        *state == TaskState::Failed
            || (*state == TaskState::Skipped && !plan.steps[id].scope_skipped)
    }) {
        TaskState::Failed
    } else {
        TaskState::Success
    };
    run.settle(state);
    run.log(None, LogStream::System, format!("本次运行: {state:?}\n"));
    Ok(())
}
