use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use storage::Store;
#[derive(Clone)]
pub struct Grant {
    pub epoch: String,
    pub projects: Value,
    pub read_paths: Vec<String>,
}
pub fn authorize(store: &Store, owner: &str, permission: &str) -> Result<Grant, String> {
    let catalog = store.catalog()?;
    let record = catalog
        .as_array()
        .ok_or("插件目录格式无效")?
        .iter()
        .find(|p| p["pack"]["manifest"]["id"].as_str() == Some(owner))
        .ok_or("插件未安装")?;
    if record["enabled"].as_bool() != Some(true) {
        return Err("插件已停用".into());
    }
    let declared = record["pack"]["manifest"]["permissions"]
        .as_array()
        .is_some_and(|p| {
            p.iter()
                .any(|v| v.as_str().or_else(|| v["name"].as_str()) == Some(permission))
        });
    let granted = record["grants"]["permissions"]
        .as_array()
        .is_some_and(|p| p.iter().any(|v| v.as_str() == Some(permission)));
    if !declared || !granted {
        return Err(format!("插件未授权: {permission}"));
    }
    let epoch = Sha256::digest(
        serde_json::to_vec(&json!([
            record["pack"],
            record["grants"],
            record["enabled"]
        ]))
        .map_err(|e| e.to_string())?,
    )
    .iter()
    .map(|byte| format!("{byte:02x}"))
    .collect();
    Ok(Grant {
        epoch,
        projects: record["grants"]["projects"].clone(),
        read_paths: record["grants"]["readPaths"]
            .as_array()
            .map(|v| {
                v.iter()
                    .filter_map(|s| s.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default(),
    })
}
impl Grant {
    pub fn project(&self, id: &str) -> Result<(), String> {
        if self.projects.as_str() == Some("*")
            || self
                .projects
                .as_array()
                .is_some_and(|p| p.iter().any(|v| v.as_str() == Some(id)))
        {
            Ok(())
        } else {
            Err("项目不在插件授权范围内".into())
        }
    }
    pub fn path(&self, path: &str) -> Result<PathBuf, String> {
        if !Path::new(path).is_absolute() {
            return Err("文件读取需要绝对路径".into());
        }
        let actual = std::fs::canonicalize(path).map_err(|e| e.to_string())?;
        if self
            .read_paths
            .iter()
            .filter_map(|root| std::fs::canonicalize(root).ok())
            .any(|root| actual.starts_with(root))
        {
            Ok(actual)
        } else {
            Err("文件不在插件授权目录内".into())
        }
    }
}
