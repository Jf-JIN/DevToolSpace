use tauri::{Emitter, Manager};

fn trace(window: &str, phase: &str, detail: &str) {
    #[cfg(debug_assertions)]
    {
        use std::io::Write;
        let entry = serde_json::json!({ "time": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or_default(), "pid": std::process::id(), "window": window, "phase": phase, "detail": detail.chars().take(500).collect::<String>() });
        if let Ok(paths) = crate::app_storage::active_paths() {
            let _ = std::fs::create_dir_all(&paths.state_dir);
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(paths.state_dir.join("plugin-windows.log")) { let _ = file.write_all(format!("{entry}\n").as_bytes()); }
        }
    }
    #[cfg(not(debug_assertions))]
    let _ = (window, phase, detail);
}

#[tauri::command]
pub async fn trace_plugin_window(window: tauri::WebviewWindow, phase: String, detail: String) -> Result<(), String> {
    if phase.len() > 60 || !phase.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'.') || detail.len() > 4096 { return Err("窗口诊断参数无效".into()); }
    let label = window.label().to_string();
    tauri::async_runtime::spawn_blocking(move || trace(&label, &phase, &detail)).await.map_err(|e| e.to_string())
}

fn session_label(session: &str) -> Result<String, String> {
    if session.is_empty() || session.len() > 80 || !session.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-') {
        return Err("插件窗口会话无效".into());
    }
    Ok(format!("plugin-{session}"))
}

#[tauri::command]
pub async fn open_plugin_window(window: tauri::WebviewWindow, session_id: String, title: String) -> Result<(), String> {
    // WebView2 window creation must run outside the synchronous IPC callback.
    // On Windows a synchronous command blocks the UI loop needed by .build().
    trace(window.label(), "native-open", &session_id);
    if window.label() != "main" { return Err("插件窗口须由主窗口创建".into()); }
    let label = session_label(&session_id)?;
    let app = window.app_handle();
    if let Some(existing) = app.get_webview_window(&label) {
        existing.show().map_err(|e| e.to_string())?;
        return existing.set_focus().map_err(|e| e.to_string());
    }
    if app.webview_windows().keys().filter(|label| label.starts_with("plugin-")).count() >= 8 { return Err("最多同时打开 8 个插件窗口".into()); }
    let script = format!("Object.defineProperty(window, '__DEVTOOLSPACE_PLUGIN_SESSION__', {{ value: '{}' }});", session_id);
    let child = tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title(format!("{} · DevToolSpace", title.chars().take(64).collect::<String>()))
        .initialization_script(&script)
        .inner_size(940.0, 680.0).min_inner_size(640.0, 440.0)
        .visible(false).build().map_err(|e| { trace("main", "native-create-error", &e.to_string()); format!("无法打开插件窗口: {e}") })?;
    trace("main", "native-created", &label);
    let handle = app.clone();
    child.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) { let _ = handle.emit_to("main", "plugin-window-closed", &session_id); }
    });
    Ok(())
}

#[tauri::command]
pub async fn close_plugin_window(window: tauri::WebviewWindow, session_id: String) -> Result<(), String> {
    if window.label() != "main" { return Err("仅主窗口可以管理插件窗口".into()); }
    if let Some(child) = window.app_handle().get_webview_window(&session_label(&session_id)?) { child.destroy().map_err(|e| e.to_string())?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{close_plugin_window, open_plugin_window, session_label};
    use std::future::Future;
    #[test]
    fn window_commands_are_dispatched_as_sendable_futures() {
        // Type-level regression: reverting these commands to synchronous functions
        // must fail the build, without creating or touching real desktop windows.
        fn open_is_async<F, Fut>(_: F)
        where F: Fn(tauri::WebviewWindow, String, String) -> Fut,
              Fut: Future<Output = Result<(), String>> + Send {}
        fn close_is_async<F, Fut>(_: F)
        where F: Fn(tauri::WebviewWindow, String) -> Fut,
              Fut: Future<Output = Result<(), String>> + Send {}
        open_is_async(open_plugin_window);
        close_is_async(close_plugin_window);
    }
    #[test]
    fn plugin_windows_only_accept_fixed_bootstrap_session_identifiers() {
        assert_eq!(session_label("a1b2-1234").unwrap(), "plugin-a1b2-1234");
        for invalid in ["", "../main", "<script>", "x?url=https://example.com", "main/../../", "x'alert(1)"] { assert!(session_label(invalid).is_err()); }
        assert!(session_label(&"x".repeat(81)).is_err());
    }
}
