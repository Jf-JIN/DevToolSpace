use dts_core::*;
use std::sync::Arc;
use tauri::{State, WebviewWindow, ipc::Channel};
type BackendState<'a> = State<'a, Arc<service::Backend>>;
fn main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("只有主窗口可以调用后端命令".into())
    }
}
#[tauri::command]
pub async fn backend_bootstrap(
    window: WebviewWindow,
    backend: BackendState<'_>,
) -> Result<Bootstrap, String> {
    main(&window)?;
    eprintln!("[startup] backend-bootstrap-start");
    let result = backend.bootstrap().await;
    eprintln!("[startup] backend-bootstrap-complete success={}", result.is_ok());
    result
}
#[tauri::command]
pub async fn backend_save_workspace(
    window: WebviewWindow,
    backend: BackendState<'_>,
    workspace: Workspace,
) -> Result<Workspace, String> {
    main(&window)?;
    backend.save(workspace).await
}
#[tauri::command]
pub async fn backend_preview(
    window: WebviewWindow,
    backend: BackendState<'_>,
    workspace: Option<Workspace>,
    selection: RunSelection,
    dirty: Option<bool>,
) -> Result<RunPreview, String> {
    main(&window)?;
    backend
        .preview(workspace, selection, dirty.unwrap_or(false))
        .await
}
#[tauri::command]
pub async fn backend_preview_snapshot(
    window: WebviewWindow,
    backend: BackendState<'_>,
    snapshot: ExecutionPlan,
) -> Result<RunPreview, String> {
    main(&window)?;
    backend.preview_snapshot(snapshot).await
}
#[tauri::command]
pub async fn backend_start(
    window: WebviewWindow,
    backend: BackendState<'_>,
    preview_id: String,
    confirmations: Vec<String>,
    on_event: Channel<RunEvent>,
) -> Result<String, String> {
    main(&window)?;
    backend
        .inner()
        .start(
            preview_id,
            confirmations,
            Arc::new(move |event| {
                let _ = on_event.send(event);
            }),
        )
        .await
}
#[tauri::command]
pub async fn backend_cancel(
    window: WebviewWindow,
    backend: BackendState<'_>,
    run_id: String,
    project_id: Option<String>,
    flow_id: Option<String>,
) -> Result<(), String> {
    main(&window)?;
    if let Some(project_id) = project_id {
        backend.cancel_scope(&run_id, &project_id, flow_id.as_deref())
    } else if flow_id.is_some() {
        Err("停止流程时必须指定所属项目".into())
    } else {
        backend.cancel(&run_id)
    }
}
#[tauri::command]
pub async fn backend_input(
    window: WebviewWindow,
    backend: BackendState<'_>,
    run_id: String,
    task_id: String,
    line: Option<String>,
    hidden: Option<bool>,
) -> Result<(), String> {
    main(&window)?;
    let run = backend
        .runs
        .get(&run_id)
        .filter(|r| !r.is_done())
        .ok_or("运行已结束或不属于当前实例")?;
    run.input(&task_id, line, hidden.unwrap_or(false)).await
}
#[tauri::command]
pub async fn backend_history(
    window: WebviewWindow,
    backend: BackendState<'_>,
    run_id: String,
) -> Result<RunHistory, String> {
    main(&window)?;
    backend.history(run_id).await
}
#[tauri::command]
pub async fn backend_histories(
    window: WebviewWindow,
    backend: BackendState<'_>,
) -> Result<Vec<HistorySummary>, String> {
    main(&window)?;
    backend.histories().await
}
#[tauri::command]
pub async fn backend_attach(
    window: WebviewWindow,
    backend: BackendState<'_>,
    run_id: String,
    on_event: Channel<RunEvent>,
) -> Result<RunHistory, String> {
    main(&window)?;
    let run = backend.runs.get(&run_id).ok_or("当前应用没有此执行")?;
    run.attach(Arc::new(move |event| {
        let _ = on_event.send(event);
    }));
    Ok(run.snapshot())
}
#[tauri::command]
pub async fn backend_delete_history(
    window: WebviewWindow,
    backend: BackendState<'_>,
    run_id: String,
) -> Result<(), String> {
    main(&window)?;
    backend.delete_history(run_id).await
}
#[tauri::command]
pub async fn backend_cleanup(
    window: WebviewWindow,
    backend: BackendState<'_>,
    remove: bool,
) -> Result<(), String> {
    main(&window)?;
    backend.cleanup(remove).await
}
#[tauri::command]
pub async fn backend_busy(
    window: WebviewWindow,
    backend: BackendState<'_>,
) -> Result<bool, String> {
    main(&window)?;
    Ok(backend.busy())
}
#[tauri::command]
pub async fn backend_validate_import(
    window: WebviewWindow,
    text: String,
) -> Result<Workspace, String> {
    main(&window)?;
    tokio::task::spawn_blocking(move || config_parse(&text))
        .await
        .map_err(|e| e.to_string())?
}
fn config_parse(text: &str) -> Result<Workspace, String> {
    if text.len() > 8 * 1024 * 1024 {
        return Err("配置文件超过 8 MiB".into());
    }
    let workspace =
        serde_json::from_str(text).map_err(|e| format!("配置文件不是有效工作区: {e}"))?;
    service::validate_workspace(&workspace)?;
    Ok(workspace)
}
#[tauri::command]
pub async fn backend_probe_interpreters(
    window: WebviewWindow,
    backend: BackendState<'_>,
    target: serde_json::Value,
) -> Result<serde_json::Value, String> {
    main(&window)?;
    if target["type"].as_str() == Some("local") {
        service::probe::local().await
    } else if target["type"].as_str() == Some("remote") {
        let binding: SshBinding =
            serde_json::from_value(target["binding"].clone()).map_err(|e| e.to_string())?;
        service::probe::remote(&backend.pool, binding.config).await
    } else {
        Err("解释器探测目标无效".into())
    }
}
