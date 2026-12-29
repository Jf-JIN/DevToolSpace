mod language_packs;
mod plugin_directory;
mod plugin_development;
mod plugin_store;
mod plugin_secrets;
// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
mod app_storage;
mod window_state;
mod backend_commands;
mod ssh_commands;
mod file_dialogs;
mod plugin_windows;
mod plugin_clipboard;
mod commands;
mod state;
use tauri::Manager;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

// Showing a hidden WebView2 window inside its synchronous IPC callback can
// re-enter the Windows message loop. Dispatch after leaving that callback.
#[tauri::command]
async fn show_ready_window(window: tauri::WebviewWindow, focus: Option<bool>) -> Result<(), String> {
    eprintln!("[startup] {} reveal-requested", window.label());
    tauri::async_runtime::spawn_blocking(move || {
        window_state::restore(&window);
        eprintln!("[startup] {} geometry-restored", window.label());
        if !window.is_visible().map_err(|e| e.to_string())? {
            window.show().map_err(|e| e.to_string())?;
        }
        eprintln!("[startup] {} window-visible", window.label());
        if focus == Some(true) { window.set_focus().map_err(|e| e.to_string())?; }
        Ok(())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_window_title(window: tauri::WebviewWindow, title: String) -> Result<(), String> {
    if title.len() > 4096 || title.contains('\0') { return Err("窗口标题无效".into()); }
    tauri::async_runtime::spawn_blocking(move || window.set_title(&title).map_err(|e| e.to_string())).await.map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    eprintln!("[startup] native-start platform={} version={}", std::env::consts::OS, env!("CARGO_PKG_VERSION"));
    tauri::Builder::default()
        .setup(|_| { eprintln!("[startup] native-setup-complete"); Ok(()) })
        .on_page_load(|webview, payload| {
            eprintln!("[startup] {} page-{:?}", webview.label(), payload.event());
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(file_dialogs::ExportTickets::default())
        .manage(std::sync::Arc::new(window_state::WindowMemory::default()))
        .manage(std::sync::Arc::new(plugin_development::DeveloperDirectories::default()))
        .manage(std::sync::Arc::new(ssh_commands::Requests::default()))
        .manage(std::sync::Arc::new(service::Backend::new(std::sync::Arc::new(|| { let paths = app_storage::active_paths()?; Ok((paths.config_dir, paths.state_dir)) }))))
        .on_window_event(|window, event| {
            window_state::on_event(window, event);
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                let app = window.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    for (label, child) in app.webview_windows() {
                        if label.starts_with("plugin-") { let _ = child.destroy(); }
                    }
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            plugin_secrets::plugin_secret,
            backend_commands::backend_bootstrap,
            backend_commands::backend_save_workspace,
            backend_commands::backend_preview,
            backend_commands::backend_preview_snapshot,
            backend_commands::backend_start,
            backend_commands::backend_cancel,
            backend_commands::backend_input,
            backend_commands::backend_history,
            backend_commands::backend_histories,
            backend_commands::backend_attach,
            backend_commands::backend_cleanup,
            backend_commands::backend_delete_history,
            backend_commands::backend_busy,
            backend_commands::backend_validate_import,
            backend_commands::backend_probe_interpreters,
            ssh_commands::ssh_probe,
            ssh_commands::ssh_test,
            ssh_commands::ssh_cancel,
            ssh_commands::ssh_set_password,
            ssh_commands::ssh_password_status,
            show_ready_window,
            window_state::remember_main_window_size,
            window_state::reset_main_window_geometry,
            set_window_title,
            app_storage::open_storage_folder,
            language_packs::list_language_packs,
            language_packs::install_language_pack,
            app_storage::storage_bootstrap,
            app_storage::storage_write,
            app_storage::storage_set_paths,
            plugin_directory::read_plugin_directory,
            plugin_development::choose_plugin_development_directory,
            plugin_development::refresh_plugin_development_directory,
            plugin_development::forget_plugin_development_directory,
            plugin_development::open_plugin_developer_tools,
            file_dialogs::pick_path,
            file_dialogs::import_text,
            file_dialogs::import_plugin_file,
            file_dialogs::select_export_file,
            file_dialogs::write_export_file,
            file_dialogs::discard_export_file,
            file_dialogs::read_script,
            plugin_windows::open_plugin_window,
            plugin_windows::close_plugin_window,
            plugin_windows::trace_plugin_window,
            plugin_clipboard::copy_plugin_text,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run({
            let exiting = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            move |app, event| {
                if let tauri::RunEvent::ExitRequested { api, .. } = event {
                    if !exiting.swap(true, std::sync::atomic::Ordering::AcqRel) {
                        api.prevent_exit();
                        let backend = app.state::<std::sync::Arc<service::Backend>>().inner().clone();
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move { backend.shutdown().await; app.exit(0); });
                    }
                }
            }
        });
}

#[cfg(test)]
mod lifecycle_tests {
    use std::future::Future;
    #[test]
    fn startup_window_commands_do_not_use_synchronous_ipc() {
        fn show_is_async<F, Fut>(_: F) where F: Fn(tauri::WebviewWindow, Option<bool>) -> Fut, Fut: Future<Output = Result<(), String>> + Send {}
        fn title_is_async<F, Fut>(_: F) where F: Fn(tauri::WebviewWindow, String) -> Fut, Fut: Future<Output = Result<(), String>> + Send {}
        show_is_async(super::show_ready_window);
        title_is_async(super::set_window_title);
    }
}
