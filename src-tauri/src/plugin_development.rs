use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, path::{Path, PathBuf}, sync::{Arc, Mutex}};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub(crate) struct DeveloperDirectories(Mutex<BTreeMap<String, (PathBuf, String)>>);
#[derive(Serialize)]
pub struct DeveloperSnapshot {
    token: String, path: String, files: BTreeMap<String, String>, maps: BTreeMap<String, String>, revision: String,
}
fn snapshot(token: String, root: &Path) -> Result<DeveloperSnapshot, String> {
    let directory = crate::plugin_directory::read_directory(root.to_path_buf())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let manifest: serde_json::Value = serde_json::from_str(&directory.files["manifest.json"]).map_err(|e| e.to_string())?;
    let mut maps = BTreeMap::new(); let mut total = 0;
    for view in manifest["views"].as_array().ok_or("插件缺少 views")? {
        let paths = match &view["js"] { serde_json::Value::String(p) => vec![p.as_str()], serde_json::Value::Array(a) => a.iter().filter_map(|p| p.as_str()).collect(), _ => vec![] };
        for script in paths {
            let relative = format!("{script}.map"); let candidate = root.join(&relative);
            if !candidate.exists() { continue; }
            let path = candidate.canonicalize().map_err(|e| e.to_string())?;
            if !path.starts_with(&root) { return Err("Source Map 不能越出开发目录".into()); }
            let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len(); total += size;
            if size > 4 * 1024 * 1024 || total > 8 * 1024 * 1024 { return Err("开发 Source Map 过大".into()); }
            use std::io::Read;
            let mut text = String::new();
            std::fs::File::open(path).map_err(|e| e.to_string())?.take(4 * 1024 * 1024 + 1).read_to_string(&mut text).map_err(|e| e.to_string())?;
            if text.len() > 4 * 1024 * 1024 { return Err("开发 Source Map 过大".into()); }
            maps.insert(relative, text);
        }
    }
    let bytes = serde_json::to_vec(&(&directory.files, &maps)).map_err(|e| e.to_string())?;
    Ok(DeveloperSnapshot { token, path: directory.path, files: directory.files, maps, revision: hex::encode(Sha256::digest(bytes)) })
}
impl DeveloperDirectories {
    fn attach(&self, root: PathBuf) -> Result<DeveloperSnapshot, String> {
        let result = snapshot(dts_core::id(), &root)?;
        let mut entries = self.0.lock().map_err(|e| e.to_string())?;
        if entries.len() >= 32 { return Err("最多同时加载 32 个开发目录".into()); }
        entries.insert(result.token.clone(), (PathBuf::from(&result.path), result.revision.clone())); Ok(result)
    }
    fn refresh(&self, token: &str, force: bool) -> Result<Option<DeveloperSnapshot>, String> {
        let (root, previous) = self.0.lock().map_err(|e| e.to_string())?.get(token).cloned().ok_or("开发目录会话已结束, 请重新选择")?;
        let next = snapshot(token.into(), &root)?;
        let mut entries = self.0.lock().map_err(|e| e.to_string())?;
        let entry = entries.get_mut(token).ok_or("开发目录会话已结束")?; entry.1 = next.revision.clone();
        Ok(if force || previous != next.revision { Some(next) } else { None })
    }
}
#[tauri::command]
pub async fn choose_plugin_development_directory(window: tauri::WebviewWindow, state: tauri::State<'_, Arc<DeveloperDirectories>>) -> Result<Option<DeveloperSnapshot>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    window.dialog().file().set_parent(&window).set_title("选择插件开发目录(含 manifest.json)").pick_folder(move |file| { let _ = tx.try_send(file); });
    let Some(file) = rx.recv().await.ok_or("开发目录选择未返回结果")? else { return Ok(None); };
    let root = file.into_path().map_err(|e| e.to_string())?; let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.attach(root).map(Some)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn refresh_plugin_development_directory(token: String, force: bool, state: tauri::State<'_, Arc<DeveloperDirectories>>) -> Result<Option<DeveloperSnapshot>, String> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || state.refresh(&token, force)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn forget_plugin_development_directory(token: String, state: tauri::State<'_, Arc<DeveloperDirectories>>) -> Result<(), String> {
    state.0.lock().map_err(|e| e.to_string())?.remove(&token); Ok(())
}
#[tauri::command]
pub async fn open_plugin_developer_tools(window: tauri::WebviewWindow, label: Option<String>) -> Result<(), String> {
    use tauri::Manager;
    let target = match label { Some(label) if label.starts_with("plugin-") => window.app_handle().get_webview_window(&label).ok_or("插件窗口已关闭")?, Some(_) => return Err("无效的插件窗口".into()), None => window };
    tauri::async_runtime::spawn_blocking(move || target.open_devtools()).await.map_err(|e| e.to_string())?; Ok(())
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn selected_directories_have_session_tokens_and_failed_reads_keep_the_last_revision() {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/plugin-development-tests").join(dts_core::id()); std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("manifest.json"),r#"{"views":[{"id":"main","js":["main.js"]}]}"#).unwrap();
        std::fs::write(root.join("permissions.json"),"[]").unwrap();std::fs::write(root.join("main.js"),"// first").unwrap();
        let state = DeveloperDirectories::default(); let first = state.attach(root.clone()).unwrap();
        assert!(state.refresh(&first.token,false).unwrap().is_none());assert!(state.refresh("../unknown",false).is_err());
        std::fs::write(root.join("main.js"),"// changed").unwrap();assert!(state.refresh(&first.token,false).unwrap().is_some());
        std::fs::write(root.join("manifest.json"),"{").unwrap();assert!(state.refresh(&first.token,false).is_err());
        std::fs::write(root.join("manifest.json"),r#"{"views":[{"id":"main","js":["main.js"]}]}"#).unwrap();assert!(state.refresh(&first.token,true).unwrap().is_some());
        assert_eq!(root.parent().unwrap().file_name().unwrap(),"plugin-development-tests");std::fs::remove_dir_all(root).unwrap();
    }
}
