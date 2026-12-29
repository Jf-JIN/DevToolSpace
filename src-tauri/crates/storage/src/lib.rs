use dts_core::*;
use serde::{Serialize, de::DeserializeOwned};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Arc,
};
pub type Locator = Arc<dyn Fn() -> Result<(PathBuf, PathBuf), String> + Send + Sync>;
#[derive(Clone)]
pub struct Store {
    locator: Locator,
}
/// Keeps the original state directory even if storage settings later change.
pub struct RunLease {
    file: std::fs::File,
    directory: PathBuf,
}
impl RunLease {
    pub fn release(self) -> Result<(), String> {
        let Self { file, directory } = self;
        directory_lock(&directory, |dir| {
            drop(file);
            let warnings = prune_run_locks(dir);
            if warnings.is_empty() {
                Ok(())
            } else {
                Err(warnings.join("; "))
            }
        })
    }
}
impl Store {
    pub fn new(locator: Locator) -> Self {
        Self { locator }
    }
    pub fn paths(&self) -> Result<(PathBuf, PathBuf), String> {
        (self.locator)()
    }
    fn locked<T>(
        &self,
        state: bool,
        action: impl FnOnce(&Path) -> Result<T, String>,
    ) -> Result<T, String> {
        let paths = self.paths()?;
        let dir = if state { paths.1 } else { paths.0 };
        directory_lock(&dir, action)
    }
    pub fn load_workspace(&self) -> Result<Workspace, String> {
        self.locked(false, |dir| {
            let path = dir.join("workspace.json");
            let w = read::<Workspace>(&path)?.unwrap_or_default();
            workflow::validate_workspace(&w)?;
            if !path.exists() {
                atomic_json(&path, &w)?;
            }
            Ok(w)
        })
    }
    pub fn save_workspace(&self, mut draft: Workspace) -> Result<Workspace, String> {
        workflow::validate_workspace(&draft)?;
        self.locked(false, |dir| {
            let path = dir.join("workspace.json");
            let current = read::<Workspace>(&path)?.unwrap_or_default();
            if current.revision != draft.revision {
                return Err("配置版本已变化, 请重新加载后保存".into());
            }
            draft.revision = current.revision.checked_add(1).ok_or("配置版本超过上限")?;
            atomic_json(&path, &draft)?;
            Ok(draft)
        })
    }
    pub fn histories(&self) -> Result<Vec<RunHistory>, String> {
        self.locked(true, |dir| {
            Ok(read(&dir.join("history.json"))?.unwrap_or_default())
        })
    }
    pub fn history(&self, id: &str) -> Result<RunHistory, String> {
        self.histories()?
            .into_iter()
            .find(|h| h.result.run_id == id)
            .ok_or("没有找到运行记录".into())
    }
    /// An OS lock, held for the complete run. Closing or crashing releases it.
    pub fn lease(&self, id: &str) -> Result<RunLease, String> {
        self.locked(true, |dir| {
            let file = run_lock(dir, id)?;
            file.try_lock()
                .map_err(|e| format!("运行记录已被其他实例占用: {e}"))?;
            Ok(RunLease {
                file,
                directory: dir.to_path_buf(),
            })
        })
    }
    pub fn remember(&self, history: &RunHistory) -> Result<(), String> {
        self.locked(true, |dir| {
            let path = dir.join("history.json");
            let mut all = read::<Vec<RunHistory>>(&path)?.unwrap_or_default();
            all.retain(|h| h.result.run_id != history.result.run_id);
            all.insert(0, history.clone());
            let mut finished = 0;
            all.retain(|h| {
                if h.result.state == TaskState::Running {
                    true
                } else {
                    finished += 1;
                    finished <= 30
                }
            });
            while serde_json::to_vec(&all).map_err(|e| e.to_string())?.len() > 14 * 1024 * 1024 {
                if all.len() > 1
                    && let Some(index) = all
                        .iter()
                        .rposition(|h| h.result.state != TaskState::Running)
                {
                    all.remove(index);
                    continue;
                }
                if let Some(record) = all
                    .iter_mut()
                    .filter(|h| !h.logs.is_empty())
                    .max_by_key(|h| h.logs.len())
                {
                    record.logs.drain(..record.logs.len().div_ceil(2));
                } else {
                    return Err("运行历史总大小超过 14 MiB, 请减少同时运行的配置规模".into());
                }
            }
            atomic_compact_json(&path, &all)
        })
    }
    pub fn delete_history(&self, id: &str) -> Result<(), String> {
        self.locked(true, |dir| {
            let path = dir.join("history.json");
            let mut all = read::<Vec<RunHistory>>(&path)?.unwrap_or_default();
            let record = all
                .iter()
                .find(|h| h.result.run_id == id)
                .ok_or("没有找到运行记录")?;
            let lease = run_lock(dir, id)?;
            lease.try_lock().map_err(|_| "该记录仍在执行, 暂不能删除")?;
            if record.result.state == TaskState::Running {
                return Err("该记录尚未结束, 请刷新历史后重试".into());
            }
            all.retain(|h| h.result.run_id != id);
            atomic_compact_json(&path, &all)?;
            drop(lease);
            let warnings = prune_run_locks(dir);
            if warnings.is_empty() {
                Ok(())
            } else {
                Err(format!(
                    "记录已处理, 但运行锁清理失败: {}",
                    warnings.join("; ")
                ))
            }
        })
    }
    pub fn cleanup(&self, remove: bool) -> Result<(), String> {
        self.locked(true, |dir| {
            let path = dir.join("history.json");
            let mut all = read::<Vec<RunHistory>>(&path)?.unwrap_or_default();
            let mut leases = Vec::new();
            for h in all.iter().filter(|h| h.result.state == TaskState::Running) {
                let file = run_lock(dir, &h.result.run_id)?;
                file.try_lock()
                    .map_err(|_| "其他应用实例仍在执行, 暂不能清空历史")?;
                leases.push(file);
            }
            if remove {
                all.clear();
            } else {
                for h in &mut all {
                    h.logs.clear();
                }
            }
            atomic_compact_json(&path, &all)?;
            drop(leases);
            let warnings = prune_run_locks(dir);
            if warnings.is_empty() {
                Ok(())
            } else {
                Err(format!(
                    "记录已处理, 但运行锁清理失败: {}",
                    warnings.join("; ")
                ))
            }
        })
    }
    pub fn catalog(&self) -> Result<serde_json::Value, String> {
        self.locked(false, |dir| {
            Ok(read(&dir.join("plugins.json"))?.unwrap_or_else(|| serde_json::json!([])))
        })
    }
    pub fn recover(&self) -> Result<Vec<String>, String> {
        self.locked(true, |dir| {
            let path = dir.join("history.json");
            let mut all = read::<Vec<RunHistory>>(&path)?.unwrap_or_default();
            let mut changed = false;
            for h in &mut all {
                if h.result.state == TaskState::Running {
                    let lease = run_lock(dir, &h.result.run_id)?;
                    match lease.try_lock() {
                        Ok(()) => {}
                        Err(std::fs::TryLockError::WouldBlock) => continue,
                        Err(error) => return Err(error.to_string()),
                    }
                    changed = true;
                    h.result.state = TaskState::Cancelled;
                    h.result.finished_at = now();
                    for (id, state) in &mut h.result.steps {
                        if !state.terminal() {
                            *state = TaskState::Cancelled;
                            h.result
                                .step_reasons
                                .insert(id.clone(), "应用已重新打开, 上一轮运行中止".into());
                        }
                    }
                    for task in h.result.tasks.values_mut() {
                        if !task.unit_state.terminal() {
                            task.unit_state = TaskState::Cancelled;
                        }
                    }
                }
            }
            if changed {
                atomic_compact_json(&path, &all)?;
            }
            Ok(prune_run_locks(dir))
        })
    }
}
// Never unlink this fixed coordination file: another process may already be waiting on its inode.
fn directory_lock<T>(
    dir: &Path,
    action: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(".backend.lock"))
        .map_err(|e| e.to_string())?;
    file.lock().map_err(|e| e.to_string())?;
    action(dir)
}
/// Called only under the directory lock, also used by every run-lease acquisition.
fn prune_run_locks(dir: &Path) -> Vec<String> {
    let mut warnings = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) => return vec![format!("无法读取运行锁目录: {e}")],
    };
    for entry in entries {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                warnings.push(e.to_string());
                continue;
            }
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(id) = name
            .strip_prefix(".run-")
            .and_then(|v| v.strip_suffix(".lock"))
        else {
            continue;
        };
        if !valid_run_id(id) {
            continue;
        }
        let path = entry.path();
        let result = (|| -> Result<(), String> {
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            // These are empty advisory-lock files, never user-authored files or links.
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Ok(());
                }
            }
            if !meta.file_type().is_file() || meta.file_type().is_symlink() || meta.len() != 0 {
                return Ok(());
            }
            let file = OpenOptions::new()
                .read(true)
                .write(true)
                .open(&path)
                .map_err(|e| e.to_string())?;
            match file.try_lock() {
                Ok(()) => {}
                Err(std::fs::TryLockError::WouldBlock) => return Ok(()),
                Err(e) => return Err(e.to_string()),
            }
            drop(file);
            match fs::remove_file(&path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(e.to_string()),
            }
        })();
        if let Err(e) = result {
            warnings.push(format!("无法清理 {name}: {e}"));
        }
    }
    warnings
}
fn valid_run_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn run_lock(dir: &Path, id: &str) -> Result<std::fs::File, String> {
    if !valid_run_id(id) {
        return Err("运行记录 ID 无效".into());
    }
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(format!(".run-{id}.lock")))
        .map_err(|e| e.to_string())
}
fn read<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    match fs::metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
        Ok(meta) => {
            if meta.len() > 16 * 1024 * 1024 {
                return Err(format!("{} 超过 16 MiB", path.display()));
            }
        }
    }
    let bytes = fs::read(path).map_err(|e| format!("无法读取 {}: {e}", path.display()))?;
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|e| format!("{} 格式无效: {e}; 原文件保留", path.display()))
}
pub fn atomic_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    atomic_bytes(path, &bytes)
}
fn atomic_compact_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    atomic_bytes(path, &bytes)
}
fn atomic_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temporary = path.with_extension(format!("{}.tmp", id()));
    let result = (|| {
        let mut f = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        f.write_all(bytes).map_err(|e| e.to_string())?;
        f.sync_all().map_err(|e| e.to_string())?;
        fs::rename(&temporary, path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}
