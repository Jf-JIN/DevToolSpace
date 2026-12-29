use serde::Serialize;
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};
use tauri_plugin_dialog::DialogExt;
#[derive(Serialize)]
pub struct PluginDirectory {
    pub(crate) path: String,
    pub(crate) files: BTreeMap<String, String>,
}
fn read_file(root: &Path, relative: &str, total: &mut usize) -> Result<String, String> {
    if relative.is_empty()
        || relative.contains(['\\', ':', '\0'])
        || relative
            .split('/')
            .any(|p| p.is_empty() || p == "." || p == "..")
    {
        return Err("插件文件必须使用目录内的相对路径".into());
    }
    let path = root
        .join(relative)
        .canonicalize()
        .map_err(|e| format!("插件文件 {relative}: {e}"))?;
    if !path.starts_with(root) {
        return Err("插件文件不能越出所选目录".into());
    }
    let file = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let size = file.metadata().map_err(|e| e.to_string())?.len();
    if size > 1024 * 1024 {
        return Err("单个插件文件超过 1 MiB".into());
    }
    *total += size as usize;
    if *total > 2 * 1024 * 1024 {
        return Err("插件目录内容超过 2 MiB".into());
    }
    use std::io::Read;
    let mut text = String::new();
    file.take(1024 * 1024 + 1)
        .read_to_string(&mut text)
        .map_err(|e| e.to_string())?;
    if text.len() > 1024 * 1024 {
        return Err("插件文件过大".into());
    }
    Ok(text)
}
pub(crate) fn read_directory(directory: PathBuf) -> Result<PluginDirectory, String> {
    let root = directory.canonicalize().map_err(|e| e.to_string())?;
    let mut total = 0;
    let mut files = BTreeMap::new();
    for name in ["manifest.json", "permissions.json"] {
        files.insert(name.into(), read_file(&root, name, &mut total)?);
    }
    let manifest: serde_json::Value =
        serde_json::from_str(&files["manifest.json"]).map_err(|e| e.to_string())?;
    if let Some(icon) = manifest.get("icon") {
        let name = icon.as_str().ok_or("插件图标路径须为文本")?;
        if !name.ends_with(".svg") { return Err("插件图标请使用 SVG 文件".into()); }
        files.insert(name.into(), read_file(&root, name, &mut total)?);
    }
    let views = manifest["views"]
        .as_array()
        .ok_or("manifest.json 缺少 views")?;
    if views.len() > 8 {
        return Err("插件最多 8 个页面".into());
    }
    for view in views {
        for key in ["html", "css", "js"] {
            let paths: Vec<_> = match &view[key] {
                serde_json::Value::String(p) => vec![p.clone()],
                serde_json::Value::Array(a) => a
                    .iter()
                    .map(|p| p.as_str().map(str::to_string).ok_or("插件路径须为文本"))
                    .collect::<Result<_, _>>()?,
                serde_json::Value::Null => vec![],
                _ => return Err("插件路径格式无效".into()),
            };
            if paths.len() > 32 {
                return Err("页面引用文件过多".into());
            }
            for path in paths {
                if !files.contains_key(&path) {
                    files.insert(path.clone(), read_file(&root, &path, &mut total)?);
                }
            }
        }
    }
    Ok(PluginDirectory {
        path: root.to_string_lossy().to_string(),
        files,
    })
}
/// Only reads files explicitly declared by a directory chosen in the system dialog.
#[tauri::command]
pub async fn read_plugin_directory(
    window: tauri::WebviewWindow,
    bundled: bool,
) -> Result<Option<PluginDirectory>, String> {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let dialog = window.dialog().file().set_parent(&window);
    if bundled {
        dialog
            .set_title("选择插件构建后的 JS(同目录需有清单和权限文件)")
            .add_filter("JavaScript", &["js"])
            .pick_file(move |file| {
                let _ = tx.try_send(file);
            });
    } else {
        dialog
            .set_title("加载插件源码目录")
            .pick_folder(move |file| {
                let _ = tx.try_send(file);
            });
    }
    let Some(file) = rx.recv().await.ok_or("插件选择窗口未返回结果")? else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    let selected = if bundled {
        Some(
            path.file_name()
                .ok_or("构建 JS 文件名无效")?
                .to_string_lossy()
                .to_string(),
        )
    } else {
        None
    };
    let root = if bundled {
        path.parent().ok_or("插件目录无效")?.to_path_buf()
    } else {
        path
    };
    tauri::async_runtime::spawn_blocking(move || {
        let directory = read_directory(root)?;
        if let Some(selected) = selected {
            let manifest: serde_json::Value =
                serde_json::from_str(&directory.files["manifest.json"])
                    .map_err(|e| e.to_string())?;
            if !manifest["views"].as_array().is_some_and(|views| {
                views.iter().any(|v| match &v["js"] {
                    serde_json::Value::String(p) => p == &selected,
                    serde_json::Value::Array(paths) => {
                        paths.iter().any(|p| p.as_str() == Some(&selected))
                    }
                    _ => false,
                })
            }) {
                return Err("所选 JS 不在同目录 manifest.json 的页面入口中".into());
            }
        }
        Ok(Some(directory))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folder_paths_cannot_escape_or_read_arbitrary_absolute_files() {
        let root = std::env::temp_dir();
        for path in ["../secret", "/absolute", "C:/secret", "a\\b", "a/../b"] {
            assert!(read_file(&root, path, &mut 0).is_err());
        }
    }
}
