use serde::Serialize;
use std::{env, path::PathBuf};

#[derive(Serialize)]
pub struct InterpreterEntry {
    name: String,
    path: Option<String>,
    version: Option<String>,
    available: bool,
}

fn discover() -> Vec<InterpreterEntry> {
    let names = ["cmd", "powershell", "pwsh", "sh", "bash", "dash", "zsh", "fish", "ash", "ksh", "csh", "tcsh", "nu", "python", "python3", "node", "deno", "bun", "java", "ruby", "perl", "lua", "php"];
    let dirs: Vec<PathBuf> = env::var_os("PATH").map(|p| env::split_paths(&p).filter(|p| p.is_absolute()).collect()).unwrap_or_default();
    let mut entries = Vec::new();
    for name in names {
        let mut found = std::collections::HashSet::new();
        for dir in &dirs {
            let path = dir.join(if cfg!(windows) { format!("{name}.exe") } else { name.to_owned() });
            let Ok(meta) = path.metadata() else { continue };
            if !meta.is_file() { continue; }
            #[cfg(unix)]
            { use std::os::unix::fs::PermissionsExt; if meta.permissions().mode() & 0o111 == 0 { continue; } }
            let display = path.to_string_lossy().into_owned();
            let key = if cfg!(windows) { display.to_lowercase() } else { display.clone() };
            if found.insert(key) { entries.push(InterpreterEntry { name: name.into(), path: Some(display), version: None, available: true }); }
        }
        if found.is_empty() { entries.push(InterpreterEntry { name: name.into(), path: None, version: None, available: false }); }
    }
    entries
}

#[tauri::command]
pub async fn probe_local_interpreters(window: tauri::WebviewWindow) -> Result<Vec<InterpreterEntry>, String> {
    if window.label() != "main" { return Err("仅主窗口可以探测本地解释器".into()); }
    tauri::async_runtime::spawn_blocking(discover).await.map_err(|e| e.to_string())
}
