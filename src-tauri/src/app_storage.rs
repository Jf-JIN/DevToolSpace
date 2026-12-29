use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

static STORAGE_LOCK: Mutex<()> = Mutex::new(());
pub(crate) fn with_storage_paths<T>(action: impl FnOnce(StoragePaths) -> Result<T, String>) -> Result<T, String> {
    let _guard = STORAGE_LOCK.lock().map_err(|_| "存储状态不可用")?;
    let paths = active_paths()?;
    ensure_dirs(&paths)?;
    action(paths)
}
const ENTRIES: &[(&str, &str, bool)] = &[
    (
        "devtoolspace.ui-simulator.workspace.v2",
        "workspace.json",
        false,
    ),
    ("devtoolspace.ui-simulator.history.v2", "history.json", true),
    (
        "devtoolspace.ui-simulator.catalog.v1",
        "catalog.json",
        false,
    ),
    ("devtoolspace.themes.v1", "themes.json", false),
    ("devtoolspace.terminal.v1", "terminal.json", false),
    ("devtoolspace.file-picker.v1", "file-picker.json", false),
    ("devtoolspace.sidebar.collapsed", "sidebar.json", false),
    ("devtoolspace.plugins.v1", "plugins.json", false),
    ("devtoolspace.locale.v1", "language.json", false),
    ("devtoolspace.window.v1", "window.json", false),
    ("devtoolspace.onboarding.v1", "onboarding.json", false),
];

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageChoice {
    #[serde(default = "system_mode")]
    mode: String,
    config_dir: Option<PathBuf>,
    state_dir: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    overwrite: Option<bool>,
}
fn system_mode() -> String {
    "system".into()
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoragePaths {
    mode: String,
    pub(crate) config_dir: PathBuf,
    pub(crate) state_dir: PathBuf,
    system_config_dir: PathBuf,
    system_state_dir: PathBuf,
    executable_dir: PathBuf,
    platform: String,
    version: String,
}
#[derive(Serialize)]
pub struct StorageBootstrap {
    paths: StoragePaths,
    cache: BTreeMap<String, String>,
    warnings: Vec<String>,
}

fn defaults() -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let executable = std::env::current_exe().map_err(|e| format!("无法读取程序路径: {e}"))?;
    let executable_dir = executable.parent().ok_or("程序目录无效")?.to_path_buf();
    if cfg!(target_os = "windows") {
        let local = std::env::var_os("LOCALAPPDATA").ok_or("未找到 LOCALAPPDATA 目录")?;
        let config = PathBuf::from(local).join("DevToolSpace");
        Ok((config.clone(), config.join("state"), executable_dir))
    } else {
        let home = PathBuf::from(std::env::var_os("HOME").ok_or("未找到用户主目录")?);
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".config"))
            .join("DevToolSpace");
        let state = std::env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".local/state"))
            .join("DevToolSpace");
        Ok((config, state, executable_dir))
    }
}
fn resolve(
    choice: &StorageChoice,
    base: (PathBuf, PathBuf, PathBuf),
) -> Result<StoragePaths, String> {
    let (system_config_dir, system_state_dir, executable_dir) = base;
    let (config_dir, state_dir) = match choice.mode.as_str() {
        "system" | "" => (system_config_dir.clone(), system_state_dir.clone()),
        "portable" => (executable_dir.clone(), executable_dir.join("state")),
        "custom" => (
            choice.config_dir.clone().ok_or("请指定配置目录")?,
            choice.state_dir.clone().ok_or("请指定运行记录目录")?,
        ),
        _ => return Err("不支持的目录模式".into()),
    };
    if !config_dir.is_absolute() || !state_dir.is_absolute() {
        return Err("数据目录必须为绝对路径".into());
    }
    Ok(StoragePaths {
        mode: if choice.mode.is_empty() {
            system_mode()
        } else {
            choice.mode.clone()
        },
        config_dir,
        state_dir,
        system_config_dir,
        system_state_dir,
        executable_dir,
        platform: std::env::consts::OS.into(),
        version: env!("CARGO_PKG_VERSION").into(),
    })
}
pub(crate) fn active_paths() -> Result<StoragePaths, String> {
    let base = defaults()?;
    let locator = base.0.join("storage-location.json");
    let choice = if locator.exists() {
        serde_json::from_slice::<StorageChoice>(
            &fs::read(&locator)
                .map_err(|e| format!("无法读取目录设置 {}: {e}", locator.display()))?,
        )
        .map_err(|e| format!("目录设置格式错误: {e}"))?
    } else {
        StorageChoice {
            mode: system_mode(),
            ..Default::default()
        }
    };
    resolve(&choice, base)
}
fn ensure_dirs(paths: &StoragePaths) -> Result<(), String> {
    for path in [&paths.config_dir, &paths.state_dir] {
        fs::create_dir_all(path)
            .map_err(|e| format!("无法创建数据目录 {}: {e}", path.display()))?;
    }
    Ok(())
}
fn entry_path(paths: &StoragePaths, filename: &str, state: bool) -> PathBuf {
    if state {
        &paths.state_dir
    } else {
        &paths.config_dir
    }
    .join(filename)
}
pub(crate) fn write_atomic(path: &Path, value: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
    fs::write(&tmp, value).map_err(|e| format!("无法写入 {}: {e}", path.display()))?;
    fs::rename(&tmp, path).map_err(|e| format!("无法保存 {}: {e}", path.display()))
}
#[tauri::command]
pub async fn storage_bootstrap() -> Result<StorageBootstrap, String> {
    eprintln!("[startup] storage-bootstrap-start");
    let result = tauri::async_runtime::spawn_blocking(read_storage)
        .await
        .map_err(|e| e.to_string())?;
    eprintln!("[startup] storage-bootstrap-complete success={}", result.is_ok());
    result
}
fn read_storage() -> Result<StorageBootstrap, String> {
    let _guard = STORAGE_LOCK.lock().map_err(|_| "存储状态不可用")?;
    let paths = active_paths()?;
    ensure_dirs(&paths)?;
    let mut cache = BTreeMap::new();
    let mut warnings = Vec::new();
    for (key, filename, state) in ENTRIES {
        // Native window preferences are optional and are not frontend drafts.
        // A corrupt size preference must not prevent workspace bootstrap.
        if *filename == "window.json" { continue; }
        let path = entry_path(&paths, filename, *state);
        if !path.exists() {
            continue;
        }
        let value: serde_json::Value = serde_json::from_slice(
            &fs::read(&path).map_err(|e| format!("无法读取 {}: {e}", path.display()))?,
        )
        .map_err(|e| format!("配置文件 {} 格式无效: {e}", path.display()))?;
        let value = if *filename == "plugins.json" {
            match crate::plugin_store::expand(&paths.config_dir, &value) {
                Ok(expanded) => {
                    if value
                        .as_array()
                        .is_some_and(|records| records.iter().any(|r| r.get("pack").is_some()))
                    {
                        if let Err(error) =
                            crate::plugin_store::commit(&paths.config_dir, &expanded)
                        {
                            warnings.push(error);
                        }
                    } else if let Err(error) =
                        crate::plugin_store::cleanup(&paths.config_dir, &value)
                    {
                        warnings.push(format!("插件残留清理未完成, 将在下次启动重试: {error}"));
                    }
                    expanded
                }
                Err(error) => serde_json::json!({"restoreError":error,"registry":value}),
            }
        } else {
            value
        };
        cache.insert((*key).into(), value.to_string());
    }
    Ok(StorageBootstrap {
        paths,
        cache,
        warnings,
    })
}
#[tauri::command]
pub async fn storage_write(key: String, value: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_storage(key, value))
        .await
        .map_err(|e| e.to_string())?
}
pub(crate) fn read_window_preferences() -> Result<Option<String>, String> {
    let _guard = STORAGE_LOCK.lock().map_err(|_| "存储状态不可用")?;
    let path = active_paths()?.config_dir.join("window.json");
    match fs::metadata(&path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
        Ok(metadata) if metadata.len() > 4096 => Err("窗口配置过大".into()),
        Ok(_) => fs::read_to_string(path).map(Some).map_err(|e| e.to_string()),
    }
}

pub(crate) fn write_window_preferences(value: String) -> Result<(), String> {
    write_storage("devtoolspace.window.v1".into(), value)
}

fn write_storage(key: String, value: String) -> Result<(), String> {
    let _guard = STORAGE_LOCK.lock().map_err(|_| "存储状态不可用")?;
    let (_, filename, state) = ENTRIES
        .iter()
        .find(|(allowed, _, _)| *allowed == key)
        .ok_or("不支持的配置项")?;
    if value.len() > 16 * 1024 * 1024 {
        return Err("配置数据超过 16 MiB".into());
    }
    let json: serde_json::Value =
        serde_json::from_str(&value).map_err(|_| "配置内容不是有效 JSON")?;
    let paths = active_paths()?;
    ensure_dirs(&paths)?;
    if *filename == "plugins.json" {
        crate::plugin_store::commit(&paths.config_dir, &json)?;
        return Ok(());
    }
    write_atomic(
        &entry_path(&paths, filename, *state),
        &serde_json::to_vec_pretty(&json).map_err(|e| e.to_string())?,
    )
}
#[tauri::command]
pub async fn storage_set_paths(
    choice: StorageChoice,
    backend: tauri::State<'_, std::sync::Arc<service::Backend>>,
) -> Result<StoragePaths, String> {
    let _guard = backend.storage_transition().await?;
    tauri::async_runtime::spawn_blocking(move || set_storage_paths(choice))
        .await
        .map_err(|e| e.to_string())?
}
fn set_storage_paths(choice: StorageChoice) -> Result<StoragePaths, String> {
    let _guard = STORAGE_LOCK.lock().map_err(|_| "存储状态不可用")?;
    let old = active_paths().or_else(|_| {
        resolve(
            &StorageChoice {
                mode: system_mode(),
                ..Default::default()
            },
            defaults()?,
        )
    })?;
    let next = resolve(&choice, defaults()?)?;
    ensure_dirs(&next)?;
    let mut copies = Vec::new();
    for (_, filename, state) in ENTRIES {
        let from = entry_path(&old, filename, *state);
        let to = entry_path(&next, filename, *state);
        if from == to {
            continue;
        }
        let content = if from.exists() {
            let bytes = fs::read(&from).map_err(|e| e.to_string())?;
            Some(if *filename == "plugins.json" {
                let value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
                serde_json::to_vec_pretty(&crate::plugin_store::expand(&old.config_dir, &value)?)
                    .map_err(|e| e.to_string())?
            } else {
                bytes
            })
        } else {
            None
        };
        if to.exists()
            && Some(fs::read(&to).map_err(|e| e.to_string())?).as_ref() != content.as_ref()
            && choice.overwrite != Some(true)
        {
            return Err(format!(
                "目标目录已有不同的 {}, 请选择空目录以避免覆盖. ",
                filename
            ));
        }
        if let Some(content) = content {
            copies.push((to, content));
        }
    }
    for (relative, content) in crate::language_packs::files(&old.config_dir)?.into_iter().chain(crate::plugin_secrets::files(&old.config_dir)?) {
        let to = next.config_dir.join(relative);
        if old.config_dir == next.config_dir {
            break;
        }
        if to.exists()
            && fs::read(&to).map_err(|e| e.to_string())? != content
            && choice.overwrite != Some(true)
        {
            return Err("目标目录已有不同语言包或安全存储文件，请选择空目录或确认备份覆盖。".into());
        }
        copies.push((to, content));
    }
    for (to, content) in copies {
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let content = if to.file_name().and_then(|v| v.to_str()) == Some("plugins.json") {
            let value = serde_json::from_slice(&content).map_err(|e| e.to_string())?;
            serde_json::to_vec_pretty(&crate::plugin_store::persist(&next.config_dir, &value)?)
                .map_err(|e| e.to_string())?
        } else {
            content
        };
        if to.exists() && fs::read(&to).map_err(|e| e.to_string())? != content {
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_nanos();
            fs::copy(&to, to.with_extension(format!("backup-{stamp}.json")))
                .map_err(|e| format!("无法备份目标配置: {e}"))?;
        }
        write_atomic(&to, &content)?;
    }
    fs::create_dir_all(&next.system_config_dir).map_err(|e| e.to_string())?;
    let saved_choice = StorageChoice {
        overwrite: None,
        ..choice
    };
    write_atomic(
        &next.system_config_dir.join("storage-location.json"),
        &serde_json::to_vec_pretty(&saved_choice).map_err(|e| e.to_string())?,
    )?;
    Ok(next)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn base() -> (PathBuf, PathBuf, PathBuf) {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/storage-tests");
        (root.join("config"), root.join("state"), root.join("bin"))
    }
    #[test]
    fn system_and_portable_paths_are_separate_from_working_directory() {
        let defaults = base();
        let system = resolve(
            &StorageChoice {
                mode: "system".into(),
                ..Default::default()
            },
            defaults.clone(),
        )
        .unwrap();
        assert_eq!(system.config_dir, defaults.0);
        assert_eq!(system.state_dir, defaults.1);
        let portable = resolve(
            &StorageChoice {
                mode: "portable".into(),
                ..Default::default()
            },
            defaults.clone(),
        )
        .unwrap();
        assert_eq!(portable.config_dir, defaults.2);
        assert_eq!(portable.state_dir, defaults.2.join("state"));
    }
    #[test]
    fn custom_paths_must_be_absolute() {
        assert!(
            resolve(
                &StorageChoice {
                    mode: "custom".into(),
                    config_dir: Some("relative".into()),
                    state_dir: Some("relative".into()),
                    ..Default::default()
                },
                base()
            )
            .is_err()
        );
    }
    #[test]
    fn atomic_write_replaces_existing_file() {
        let root = base().0.join(std::process::id().to_string());
        fs::create_dir_all(&root).unwrap();
        let file = root.join("test.json");
        write_atomic(&file, b"1").unwrap();
        write_atomic(&file, b"2").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"2");
        fs::remove_file(file).unwrap();
    }
}

#[tauri::command]
pub async fn open_storage_folder(app: tauri::AppHandle, kind: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    tauri::async_runtime::spawn_blocking(move || {
        let paths = active_paths()?;
        let path = match kind.as_str() {
            "config" => paths.config_dir,
            "state" => paths.state_dir,
            "languages" => paths.config_dir.join("languages"),
            "plugins" => paths.config_dir.join("plugins"),
            _ => return Err("不支持的目录类型".into()),
        };
        fs::create_dir_all(&path).map_err(|e| e.to_string())?;
        app.opener()
            .open_path(path.to_string_lossy().to_string(), None::<&str>)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
