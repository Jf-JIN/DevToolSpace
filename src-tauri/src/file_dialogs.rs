use serde::Serialize;
use tauri_plugin_dialog::DialogExt;
static LAST_DIRECTORY: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);
fn remember_directory(path: &std::path::Path, directory: bool) {
    let value = if directory {
        Some(path.to_path_buf())
    } else {
        path.parent().map(std::path::Path::to_path_buf)
    };
    if let Ok(mut last) = LAST_DIRECTORY.lock() {
        *last = value.clone();
    }
    if let Some(path) = value {
        tauri::async_runtime::spawn(async move {
            let _ = crate::app_storage::storage_write(
                "devtoolspace.file-picker.v1".into(),
                serde_json::to_string(&path.to_string_lossy()).unwrap(),
            )
            .await;
        });
    }
}
fn initial_location(
    value: Option<String>,
    directory: bool,
) -> Option<(std::path::PathBuf, Option<String>)> {
    let value = value.filter(|value| !value.trim().is_empty() && !value.contains('\0'))?;
    let path = std::path::PathBuf::from(value);
    if !path.is_absolute() {
        return None;
    }
    if path.is_dir() {
        return Some((path, None));
    }
    let filename = if directory {
        None
    } else {
        path.file_name()
            .map(|name| name.to_string_lossy().to_string())
    };
    let mut parent = path.parent();
    while let Some(current) = parent {
        if current.is_dir() {
            return Some((current.to_path_buf(), filename));
        }
        parent = current.parent();
    }
    None
}

#[derive(Serialize)]
pub struct ImportedFile {
    path: String,
    contents: String,
}

fn owned_dialog(
    window: &tauri::WebviewWindow,
    title: &str,
) -> tauri_plugin_dialog::FileDialogBuilder<tauri::Wry> {
    let builder = window.dialog().file().set_title(title);
    #[cfg(desktop)]
    let builder = builder.set_parent(window);
    let previous = LAST_DIRECTORY
        .lock()
        .ok()
        .and_then(|last| last.clone())
        .or_else(|| {
            let paths = crate::app_storage::active_paths().ok()?;
            let text = std::fs::read_to_string(paths.config_dir.join("file-picker.json")).ok()?;
            let path: String = serde_json::from_str(&text).ok()?;
            let path = std::path::PathBuf::from(path);
            path.is_dir().then_some(path)
        });
    let builder = if let Some(path) = previous {
        builder.set_directory(path)
    } else {
        builder
    };
    builder
}

#[tauri::command]
pub async fn pick_path(
    window: tauri::WebviewWindow,
    directory: bool,
    initial_path: Option<String>,
) -> Result<Option<String>, String> {
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let location =
        tauri::async_runtime::spawn_blocking(move || initial_location(initial_path, directory))
            .await
            .map_err(|e| e.to_string())?;
    let mut dialog = owned_dialog(
        &window,
        if directory {
            "选择文件夹"
        } else {
            "选择文件"
        },
    );
    if let Some((path, filename)) = location {
        dialog = dialog.set_directory(path);
        if let Some(name) = filename {
            dialog = dialog.set_file_name(name);
        }
    }
    if directory {
        dialog.pick_folder(move |path| {
            let _ = sender.try_send(path);
        });
    } else {
        dialog.pick_file(move |path| {
            let _ = sender.try_send(path);
        });
    }
    let selected = receiver
        .recv()
        .await
        .ok_or("系统文件选择窗口未能返回结果")?;
    selected
        .map(|file| {
            file.into_path()
                .map(|path| {
                    remember_directory(&path, directory);
                    path.to_string_lossy().into_owned()
                })
                .map_err(|e| e.to_string())
        })
        .transpose()
}

#[tauri::command]
pub async fn import_text(
    window: tauri::WebviewWindow,
    kind: Option<String>,
) -> Result<Option<ImportedFile>, String> {
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let commands = kind.as_deref() == Some("commands");
    let _ = window.set_focus();
    let dialog = owned_dialog(
        &window,
        if commands {
            "导入命令"
        } else {
            "导入配置"
        },
    );
    let dialog = if commands {
        dialog
            .add_filter(
                "命令文本",
                &["cmd", "bat", "ps1", "sh", "txt", "py", "spec"],
            )
            .add_filter("所有文件", &["*"])
    } else {
        dialog.add_filter("JSON 配置", &["json"])
    };
    dialog.pick_file(move |path| {
        let _ = sender.try_send(path);
    });
    let Some(file) = receiver
        .recv()
        .await
        .ok_or("系统文件选择窗口未能返回结果")?
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    remember_directory(&path, false);
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
        if meta.len() > 16 * 1024 * 1024 {
            return Err("导入文件超过 16 MiB".into());
        }
        let contents = if commands {
            decode_script(std::fs::read(&path).map_err(|e| format!("无法读取命令: {e}"))?)?
        } else {
            std::fs::read_to_string(&path).map_err(|e| format!("无法读取配置: {e}"))?
        };
        Ok(Some(ImportedFile {
            path: path.to_string_lossy().into_owned(),
            contents,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct ImportedPluginFile {
    path: String,
    contents: Vec<u8>,
}

fn read_plugin_import(path: std::path::PathBuf) -> Result<ImportedPluginFile, String> {
    use std::io::Read;
    const LIMIT: u64 = 16 * 1024 * 1024;
    let file = std::fs::File::open(&path).map_err(|e| format!("无法读取插件包: {e}"))?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > LIMIT {
        return Err("Plugin import files cannot exceed 16 MiB.".into());
    }
    let mut contents = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut contents)
        .map_err(|e| e.to_string())?;
    if contents.len() as u64 > LIMIT {
        return Err("Plugin import files cannot exceed 16 MiB.".into());
    }
    Ok(ImportedPluginFile {
        path: path.to_string_lossy().into_owned(),
        contents,
    })
}

#[tauri::command]
pub async fn import_plugin_file(
    window: tauri::WebviewWindow,
) -> Result<Option<ImportedPluginFile>, String> {
    if window.label() != "main" {
        return Err("插件包仅能从主窗口导入".into());
    }
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    owned_dialog(&window, "导入插件包")
        .add_filter("插件包 ZIP / JSON", &["zip", "json"])
        .pick_file(move |path| {
            let _ = sender.try_send(path);
        });
    let Some(file) = receiver
        .recv()
        .await
        .ok_or("系统文件选择窗口未能返回结果")?
    else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    remember_directory(&path, false);
    tauri::async_runtime::spawn_blocking(move || read_plugin_import(path).map(Some))
        .await
        .map_err(|e| e.to_string())?
}

struct ExportGrant {
    owner: String,
    path: std::path::PathBuf,
    created: std::time::Instant,
}
#[derive(Default)]
pub struct ExportTickets {
    entries: std::sync::Mutex<std::collections::HashMap<String, ExportGrant>>,
}
#[derive(Serialize)]
pub struct ExportDestination {
    ticket: String,
    path: String,
}
impl ExportTickets {
    fn grant(&self, owner: &str, path: std::path::PathBuf) -> Result<ExportDestination, String> {
        static SERIAL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let sequence = SERIAL.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?;
        let ticket = format!("{}-{sequence}", now.as_nanos());
        let mut entries = self.entries.lock().map_err(|e| e.to_string())?;
        entries.retain(|_, grant| grant.created.elapsed() < std::time::Duration::from_secs(900));
        if entries.len() >= 32 {
            return Err("待保存文件过多, 请关闭未使用的导出窗口后重试".into());
        }
        let destination = ExportDestination {
            ticket: ticket.clone(),
            path: path.to_string_lossy().into_owned(),
        };
        entries.insert(
            ticket,
            ExportGrant {
                owner: owner.to_string(),
                path,
                created: std::time::Instant::now(),
            },
        );
        Ok(destination)
    }
    fn take(&self, owner: &str, ticket: &str) -> Result<std::path::PathBuf, String> {
        let mut entries = self.entries.lock().map_err(|e| e.to_string())?;
        let grant = entries
            .get(ticket)
            .ok_or("保存授权已失效, 请重新选择保存位置")?;
        if grant.owner != owner {
            return Err("保存授权不属于此窗口".into());
        }
        if grant.created.elapsed() >= std::time::Duration::from_secs(900) {
            entries.remove(ticket);
            return Err("保存授权已过期, 请重新选择保存位置".into());
        }
        Ok(entries.remove(ticket).unwrap().path)
    }
}

#[tauri::command]
pub async fn select_export_file(
    window: tauri::WebviewWindow,
    tickets: tauri::State<'_, ExportTickets>,
    filename: String,
) -> Result<Option<ExportDestination>, String> {
    let (sender, mut receiver) = tauri::async_runtime::channel(1);
    let _ = window.set_focus();
    owned_dialog(&window, "导出文件")
        .set_file_name(&filename)
        .save_file(move |path| {
            let _ = sender.try_send(path);
        });
    let Some(file) = receiver.recv().await.ok_or("系统保存窗口未能返回结果")? else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    remember_directory(&path, false);
    tickets.grant(window.label(), path).map(Some)
}

#[tauri::command]
pub async fn write_export_file(
    window: tauri::WebviewWindow,
    tickets: tauri::State<'_, ExportTickets>,
    ticket: String,
    contents: Vec<u8>,
) -> Result<(), String> {
    if contents.len() > 16 * 1024 * 1024 {
        return Err("导出内容超过 16 MiB".into());
    }
    let path = tickets.take(window.label(), &ticket)?;
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::write(path, contents).map_err(|e| format!("无法写入导出文件: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn discard_export_file(
    window: tauri::WebviewWindow,
    tickets: tauri::State<'_, ExportTickets>,
    ticket: String,
) {
    let _ = tickets.take(window.label(), &ticket);
}

#[tauri::command]
pub async fn read_script(path: String, base_dir: Option<String>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = std::path::PathBuf::from(&path);
        if !file.is_absolute() {
            let base = base_dir
                .filter(|p| !p.is_empty())
                .ok_or("相对脚本路径需要配置项目根目录或工作目录")?;
            if !std::path::Path::new(&base).is_absolute() {
                return Err("脚本工作目录需要是绝对路径".into());
            }
            file = std::path::PathBuf::from(base).join(file);
        }
        if std::fs::metadata(&file)
            .map_err(|e| format!("无法读取脚本 {path}: {e}"))?
            .len()
            > 16 * 1024 * 1024
        {
            return Err("脚本文件超过 16 MiB".into());
        }
        let bytes = std::fs::read(&file).map_err(|e| format!("无法读取脚本 {path}: {e}"))?;
        decode_script(bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn decode_script(bytes: Vec<u8>) -> Result<String, String> {
    if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        if bytes.len() % 2 != 0 {
            return Err("UTF-16 脚本编码不完整".into());
        }
        let le = bytes[0] == 0xff;
        let units: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|p| {
                if le {
                    u16::from_le_bytes([p[0], p[1]])
                } else {
                    u16::from_be_bytes([p[0], p[1]])
                }
            })
            .collect();
        String::from_utf16(&units).map_err(|e| format!("脚本不是有效的 UTF-16: {e}"))
    } else {
        String::from_utf8(bytes)
            .map_err(|e| format!("脚本需要使用 UTF-8 或带 BOM 的 UTF-16 编码: {e}"))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn picker_uses_current_input_directory_or_nearest_existing_parent() {
        let root = std::env::temp_dir().join(format!("dts-picker-{}", dts_core::id()));
        std::fs::create_dir_all(&root).unwrap();
        let selected = super::initial_location(
            Some(root.join("missing.txt").to_string_lossy().to_string()),
            false,
        )
        .unwrap();
        assert_eq!(selected.0, root);
        assert_eq!(selected.1.as_deref(), Some("missing.txt"));
        let selected = super::initial_location(
            Some(root.join("missing/folder").to_string_lossy().to_string()),
            true,
        )
        .unwrap();
        assert_eq!(selected.0, root);
        assert!(selected.1.is_none());
        assert!(super::initial_location(Some("relative/path".into()), false).is_none());
        std::fs::remove_dir(&root).unwrap();
    }
    use super::{ExportTickets, decode_script};

    #[test]
    fn plugin_import_preserves_binary_bytes_and_rejects_oversized_files() {
        use std::io::Write;
        let root = std::env::temp_dir().join(format!(
            "dts-plugin-import-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let path = root.join("plugin.zip");
        let bytes = b"PK\x03\x04\x00\xff\x80";
        std::fs::File::create(&path)
            .unwrap()
            .write_all(bytes)
            .unwrap();
        let imported = super::read_plugin_import(path.clone()).unwrap();
        assert_eq!(imported.contents, bytes);
        assert_eq!(imported.path, path.to_string_lossy());
        std::fs::File::create(&path)
            .unwrap()
            .set_len(16 * 1024 * 1024 + 1)
            .unwrap();
        assert!(super::read_plugin_import(path.clone()).is_err());
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn export_destination_is_window_scoped_and_single_use() {
        let tickets = ExportTickets::default();
        let target = tickets
            .grant("main", std::path::PathBuf::from("selected.zip"))
            .unwrap();
        assert!(tickets.take("other", &target.ticket).is_err());
        assert_eq!(
            tickets.take("main", &target.ticket).unwrap(),
            std::path::PathBuf::from("selected.zip")
        );
        assert!(tickets.take("main", &target.ticket).is_err());
    }

    #[test]
    fn abandoned_and_expired_export_destinations_cannot_be_used() {
        let tickets = ExportTickets::default();
        let abandoned = tickets
            .grant("main", std::path::PathBuf::from("cancelled.zip"))
            .unwrap();
        tickets.take("main", &abandoned.ticket).unwrap();
        assert!(tickets.take("main", &abandoned.ticket).is_err());
        let expired = tickets
            .grant("main", std::path::PathBuf::from("expired.zip"))
            .unwrap();
        tickets
            .entries
            .lock()
            .unwrap()
            .get_mut(&expired.ticket)
            .unwrap()
            .created = std::time::Instant::now() - std::time::Duration::from_secs(901);
        assert!(tickets.take("main", &expired.ticket).is_err());
    }

    #[test]
    fn script_encoding_preserves_unicode_and_rejects_broken_utf16() {
        let text = "Write-Output '你好 🚀'\r\n";
        assert_eq!(decode_script(text.as_bytes().to_vec()).unwrap(), text);
        for little_endian in [true, false] {
            let mut bytes = if little_endian {
                vec![0xff, 0xfe]
            } else {
                vec![0xfe, 0xff]
            };
            for unit in text.encode_utf16() {
                bytes.extend_from_slice(&if little_endian {
                    unit.to_le_bytes()
                } else {
                    unit.to_be_bytes()
                });
            }
            assert_eq!(decode_script(bytes).unwrap(), text);
        }
        assert!(decode_script(vec![0xff, 0xfe, 0x41]).is_err());
        assert!(decode_script(vec![0xff, 0xfe, 0x00, 0xd8]).is_err());
    }
}
