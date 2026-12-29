use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri::Manager;

/// Only the main SDK host may relay a granted write; no read API is exposed.
#[tauri::command]
pub fn copy_plugin_text(window: tauri::WebviewWindow, text: String) -> Result<(), String> {
    if window.label() != "main" { return Err("只能由主窗口的插件宿主写入剪贴板".into()); }
    if text.len() > 2 * 1024 * 1024 || text.contains('\0') { return Err("复制内容过长或含无效字符".into()); }
    window.app_handle().clipboard().write_text(text).map_err(|error| error.to_string())
}
