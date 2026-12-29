//! Installed code remains in separate per-plugin folders; the catalog holds state and references.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::path::Path;
fn identifier(value: &str) -> Result<(), String> {
    if value.is_empty()
        || value.len() > 100
        || !value.as_bytes()[0].is_ascii_alphanumeric()
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err("插件标识无效".into());
    }
    Ok(())
}
pub(crate) fn expand(root: &Path, catalog: &Value) -> Result<Value, String> {
    let records = catalog.as_array().ok_or("插件索引应为数组")?;
    let mut result = Vec::new();
    for record in records {
        if record.get("pack").is_some() {
            result.push(record.clone());
            continue;
        }
        let id = record["id"].as_str().ok_or("插件索引缺少 ID")?;
        identifier(id)?;
        let relative = record["package"].as_str().ok_or("插件索引缺少目录")?;
        let prefix = format!("plugins/{id}/");
        let digest = relative
            .strip_prefix(&prefix)
            .ok_or("插件目录不属于当前插件")?;
        if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("插件目录引用无效".into());
        }
        let base = root.canonicalize().map_err(|e| e.to_string())?;
        let path = root
            .join(relative)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if !path.starts_with(&base) {
            return Err("插件目录越出配置路径".into());
        }
        let files = crate::plugin_directory::read_directory(path)?.files;
        let mut manifest: Value =
            serde_json::from_str(&files["manifest.json"]).map_err(|e| e.to_string())?;
        if manifest["id"].as_str() != Some(id) {
            return Err("插件元信息与安装索引不一致".into());
        }
        let permissions: Value =
            serde_json::from_str(&files["permissions.json"]).map_err(|e| e.to_string())?;
        let definitions = manifest
            .as_object_mut()
            .ok_or("插件元信息无效")?
            .remove("views")
            .ok_or("缺少插件页面")?;
        manifest["permissions"] = permissions;
        if let Some(name) = manifest.get("icon").and_then(Value::as_str).map(str::to_string) {
            manifest["icon"] = Value::String(files.get(&name).ok_or("插件图标文件不存在")?.clone());
        }
        let mut views = Vec::new();
        for view in definitions.as_array().ok_or("插件页面格式无效")? {
            let read = |field: &str| -> Result<String, String> {
                let paths = match &view[field] {
                    Value::Null => vec![],
                    Value::String(p) => vec![p.clone()],
                    Value::Array(a) => a
                        .iter()
                        .map(|p| p.as_str().map(str::to_string).ok_or("页面路径不是文本"))
                        .collect::<Result<_, _>>()?,
                    _ => return Err("页面路径无效".into()),
                };
                let mut content = Vec::new();
                for p in paths {
                    content.push(files.get(&p).ok_or("页面文件不存在")?.clone());
                }
                Ok(content.join(if field == "js" { "\n;\n" } else { "\n" }))
            };
            views.push(json!({"id":view["id"],"title":view["title"],"html":read("html")?,"css":read("css")?,"js":read("js")?}));
        }
        let mut installed = record.clone();
        let object = installed.as_object_mut().ok_or("插件记录无效")?;
        object.remove("id");
        object.remove("package");
        object.insert(
            "pack".into(),
            json!({"schemaVersion":1,"manifest":manifest,"views":views}),
        );
        result.push(installed);
    }
    Ok(Value::Array(result))
}
/// Stage immutable content files first. The caller atomically replaces the small registry last.
pub(crate) fn persist(root: &Path, catalog: &Value) -> Result<Value, String> {
    let records = catalog.as_array().ok_or("插件目录应为数组")?;
    if records.len() > 128 {
        return Err("最多安装 128 个插件".into());
    }
    let mut result = Vec::new();
    let mut ids = std::collections::BTreeSet::new();
    for record in records {
        let pack = &record["pack"];
        let manifest = &pack["manifest"];
        let id = manifest["id"].as_str().ok_or("插件缺少 ID")?;
        identifier(id)?;
        if !ids.insert(id) {
            return Err("插件 ID 重复".into());
        }
        let bytes = serde_json::to_vec(pack).map_err(|e| e.to_string())?;
        if bytes.len() > 1024 * 1024 {
            return Err("插件包超过 1 MiB".into());
        }
        let digest = hex::encode(Sha256::digest(&bytes));
        let relative = format!("plugins/{id}/{digest}");
        let folder = root.join(&relative);
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let canonical_root = root.canonicalize().map_err(|e| e.to_string())?;
        if !folder
            .canonicalize()
            .map_err(|e| e.to_string())?
            .starts_with(&canonical_root)
        {
            return Err("插件目录越界".into());
        }
        let mut files = std::collections::BTreeMap::new();
        let mut views = Vec::new();
        for view in pack["views"].as_array().ok_or("插件缺少页面")? {
            let view_id = view["id"].as_str().ok_or("页面缺少 ID")?;
            identifier(view_id)?;
            let prefix = format!("views/{view_id}/");
            for (field, file) in [
                ("html", "index.html"),
                ("css", "style.css"),
                ("js", "main.js"),
            ] {
                files.insert(
                    prefix.clone() + file,
                    view[field].as_str().ok_or("页面内容应为文本")?.to_string(),
                );
            }
            views.push(json!({"id":view_id,"title":view["title"],"html":prefix.clone()+"index.html","css":[prefix.clone()+"style.css"],"js":[prefix+"main.js"]}));
        }
        let mut metadata = manifest.clone();
        metadata
            .as_object_mut()
            .ok_or("插件清单无效")?
            .remove("permissions");
        metadata["views"] = Value::Array(views);
        if let Some(icon) = manifest.get("icon").and_then(Value::as_str) {
            if icon.len() > 64 * 1024 { return Err("插件图标超过 64 KiB".into()); }
            files.insert("icon.svg".into(), icon.to_string());
            metadata["icon"] = Value::String("icon.svg".into());
        }
        files.insert(
            "manifest.json".into(),
            serde_json::to_string_pretty(&metadata).unwrap(),
        );
        files.insert(
            "permissions.json".into(),
            serde_json::to_string_pretty(&manifest["permissions"]).unwrap(),
        );
        for (name, text) in files {
            let path = folder.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
            if !path
                .parent()
                .unwrap()
                .canonicalize()
                .map_err(|e| e.to_string())?
                .starts_with(&canonical_root)
            {
                return Err("插件页面目录越界".into());
            }
            if std::fs::read_to_string(&path).ok().as_deref() != Some(&text) {
                crate::app_storage::write_atomic(&path, text.as_bytes())?;
            }
        }
        let mut state = record.clone();
        let object = state.as_object_mut().ok_or("插件安装记录无效")?;
        object.remove("pack");
        object.insert("id".into(), id.into());
        object.insert("package".into(), relative.into());
        result.push(state);
    }
    Ok(Value::Array(result))
}

/// Commit the index before removing code, so a failed save can never erase an installed package.
pub(crate) fn commit(root: &Path, catalog: &Value) -> Result<Value, String> {
    let index = persist(root, catalog)?;
    crate::app_storage::write_atomic(
        &root.join("plugins.json"),
        &serde_json::to_vec_pretty(&index).map_err(|e| e.to_string())?,
    )?;
    cleanup(root, &index).map_err(|e| format!("插件列表已保存, 但残留文件清理失败: {e}"))?;
    Ok(index)
}

fn linked(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Includes directory junctions, which must not be followed during recursive deletion.
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn plain_tree(path: &Path, depth: usize, count: &mut usize) -> Result<(), String> {
    *count += 1;
    if depth > 64 || *count > 4096 {
        return Err("插件快照目录层级或文件数异常".into());
    }
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if linked(&metadata) {
        return Err(format!("拒绝清理链接或重解析点: {}", path.display()));
    }
    if metadata.is_dir() {
        for entry in std::fs::read_dir(path).map_err(|e| e.to_string())? {
            plain_tree(&entry.map_err(|e| e.to_string())?.path(), depth + 1, count)?;
        }
    }
    Ok(())
}

/// Collect only recognizable, unreferenced installation snapshots in the active configuration root.
/// Callers hold STORAGE_LOCK and provide the successfully committed, validated index.
pub(crate) fn cleanup(root: &Path, index: &Value) -> Result<(), String> {
    let records = index.as_array().ok_or("插件索引应为数组, 已取消清理")?;
    let plugins = root.join("plugins");
    if !plugins.exists() {
        return crate::plugin_secrets::cleanup(root, index);
    }
    if linked(&std::fs::symlink_metadata(&plugins).map_err(|e| e.to_string())?) {
        return Err("插件安装根目录是链接, 已取消清理".into());
    }
    let base = plugins.canonicalize().map_err(|e| e.to_string())?;
    let canonical_root = root.canonicalize().map_err(|e| e.to_string())?;
    if base.parent() != Some(canonical_root.as_path()) {
        return Err("插件安装目录越界".into());
    }
    let mut active = BTreeSet::new();
    // Validate every reference before deleting anything. Never guess when the index is corrupt.
    for record in records {
        let id = record["id"].as_str().ok_or("插件索引缺少 ID, 已取消清理")?;
        identifier(id)?;
        let relative = record["package"]
            .as_str()
            .ok_or("插件索引缺少目录, 已取消清理")?;
        let prefix = format!("plugins/{id}/");
        let digest = relative
            .strip_prefix(&prefix)
            .ok_or("插件索引目录不匹配, 已取消清理")?;
        if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("插件快照引用无效, 已取消清理".into());
        }
        let directory = root
            .join(relative)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if !directory.starts_with(&base)
            || directory.parent().and_then(Path::parent) != Some(base.as_path())
        {
            return Err("插件快照引用越界, 已取消清理".into());
        }
        active.insert(directory);
    }
    let mut errors = Vec::new();
    for entry in std::fs::read_dir(&base).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let id = entry.file_name().to_string_lossy().into_owned();
        let metadata = std::fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if identifier(&id).is_err() || !metadata.is_dir() || linked(&metadata) {
            continue;
        }
        let directory = entry.path().canonicalize().map_err(|e| e.to_string())?;
        if directory.parent() != Some(base.as_path()) {
            return Err("插件目录越界, 已取消清理".into());
        }
        let mut removed_snapshot = false;
        for child in std::fs::read_dir(&directory).map_err(|e| e.to_string())? {
            let child = child.map_err(|e| e.to_string())?;
            let hash = child.file_name().to_string_lossy().into_owned();
            if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
                continue;
            }
            let path = child.path();
            let metadata = std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if !metadata.is_dir() || linked(&metadata) {
                continue;
            }
            let canonical = path.canonicalize().map_err(|e| e.to_string())?;
            if active.contains(&canonical) {
                continue;
            }
            let remove = || -> Result<bool, String> {
                if canonical.parent() != Some(directory.as_path()) {
                    return Err("快照目录越界".into());
                }
                plain_tree(&path, 0, &mut 0)?;
                let manifest = path.join("manifest.json");
                if !manifest.is_file()
                    || std::fs::metadata(&manifest)
                        .map_err(|e| e.to_string())?
                        .len()
                        > 1024 * 1024
                {
                    return Ok(false);
                }
                let value: Value = match serde_json::from_slice(
                    &std::fs::read(&manifest).map_err(|e| e.to_string())?,
                ) {
                    Ok(v) => v,
                    Err(_) => return Ok(false),
                };
                if value["id"].as_str() != Some(id.as_str())
                    || !value["views"].is_array()
                    || !path.join("permissions.json").is_file()
                {
                    return Ok(false);
                }
                // Recheck resolved target immediately before recursive removal.
                if path.canonicalize().map_err(|e| e.to_string())? != canonical
                    || linked(&std::fs::symlink_metadata(&path).map_err(|e| e.to_string())?)
                {
                    return Err("清理期间插件路径发生变化".into());
                }
                std::fs::remove_dir_all(&canonical)
                    .map_err(|e| format!("{}: {e}", canonical.display()))?;
                Ok(true)
            };
            match remove() {
                Ok(true) => removed_snapshot = true,
                Ok(false) => {}
                Err(e) => errors.push(e),
            }
        }
        // Remove the plugin ID folder only when our snapshot deletion left it genuinely empty.
        if removed_snapshot
            && std::fs::read_dir(&directory)
                .map_err(|e| e.to_string())?
                .next()
                .is_none()
        {
            std::fs::remove_dir(&directory).map_err(|e| e.to_string())?;
        }
    }
    if errors.is_empty() {
        crate::plugin_secrets::cleanup(root, index)
    } else {
        Err(errors.join("; "))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("target/plugin-cleanup-tests")
                .join(dts_core::id());
            std::fs::create_dir_all(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let base = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("target/plugin-cleanup-tests")
                .canonicalize()
                .unwrap();
            let root = self.0.canonicalize().unwrap();
            assert_eq!(root.parent(), Some(base.as_path()));
            std::fs::remove_dir_all(root).unwrap();
        }
    }
    fn package(id: &str, code: &str) -> Value {
        json!({"pack":{"schemaVersion":1,"manifest":{"id":id,"name":id,"permissions":[]},"views":[{"id":"main","title":"main","html":"<div></div>","css":"","js":code}]},"enabled":true,"data":{"saved":"private"},"grants":{"permissions":[]}})
    }
    #[test]
    fn optional_icon_is_saved_as_a_separate_file_and_restored_after_restart() {
        let fixture = Fixture::new();
        let mut original = package("example.custom-icon", "// code");
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path d=\"M2 2h20v20H2z\"/></svg>";
        original["pack"]["manifest"]["icon"] = Value::String(svg.into());
        let registry = persist(&fixture.0, &json!([original.clone()])).unwrap();
        let folder = fixture.0.join(registry[0]["package"].as_str().unwrap());
        assert_eq!(std::fs::read_to_string(folder.join("icon.svg")).unwrap(), svg);
        let metadata: Value = serde_json::from_slice(&std::fs::read(folder.join("manifest.json")).unwrap()).unwrap();
        assert_eq!(metadata["icon"], "icon.svg");
        assert_eq!(expand(&fixture.0, &registry).unwrap(), json!([original]));
    }
    #[test]
    fn committed_uninstall_removes_all_snapshots_and_preserves_installed_plugins() {
        let fixture = Fixture::new();
        let root = &fixture.0;
        let mut kept = package("example.kept", "keep");
        kept["enabled"] = false.into();
        let removed = package("example.removed", "old");
        let index = commit(root, &json!([kept.clone(), removed])).unwrap();
        let current = root.join(index[0]["package"].as_str().unwrap());
        persist(
            root,
            &json!([package("example.removed", "staged old version")]),
        )
        .unwrap();
        let unknown = root.join("plugins/user-source/project");
        std::fs::create_dir_all(&unknown).unwrap();
        std::fs::write(unknown.join("source.js"), "not installed").unwrap();
        let next = commit(root, &json!([kept.clone()])).unwrap();
        assert!(current.exists());
        assert!(!root.join("plugins/example.removed").exists());
        assert!(unknown.join("source.js").exists());
        assert_eq!(expand(root, &next).unwrap(), json!([kept]));
        let disk: Value =
            serde_json::from_slice(&std::fs::read(root.join("plugins.json")).unwrap()).unwrap();
        assert_eq!(disk, next);
        commit(root, &json!([])).unwrap();
        assert!(!root.join("plugins/example.kept").exists());
    }
    #[test]
    fn startup_collection_removes_previous_orphans_and_update_versions() {
        let fixture = Fixture::new();
        let root = &fixture.0;
        let index = commit(root, &json!([package("example.kept", "v1")])).unwrap();
        let previous = root.join(index[0]["package"].as_str().unwrap());
        let updated = commit(root, &json!([package("example.kept", "v2")])).unwrap();
        assert!(!previous.exists());
        let active = root.join(updated[0]["package"].as_str().unwrap());
        persist(root, &json!([package("example.orphan", "unregistered")])).unwrap();
        cleanup(root, &updated).unwrap();
        assert!(active.exists());
        assert!(!root.join("plugins/example.orphan").exists());
        cleanup(root, &updated).unwrap(); // Repeating startup is harmless.
    }
    #[test]
    fn failed_index_commit_and_invalid_indexes_never_trigger_collection() {
        let fixture = Fixture::new();
        let root = &fixture.0;
        let index = commit(root, &json!([package("example.keep", "code")])).unwrap();
        let code = root.join(index[0]["package"].as_str().unwrap());
        for invalid in [
            json!({}),
            json!([{"id":"../outside","package":"plugins/../outside"}]),
            json!([{"id":"example.keep","package":"plugins/example.keep/not-a-version"}]),
        ] {
            assert!(cleanup(root, &invalid).is_err());
            assert!(code.exists());
        }
        std::fs::remove_file(root.join("plugins.json")).unwrap();
        std::fs::create_dir(root.join("plugins.json")).unwrap();
        assert!(commit(root, &json!([])).is_err());
        assert!(code.exists());
        std::fs::remove_dir(root.join("plugins.json")).unwrap();
    }
    #[cfg(any(unix, windows))]
    fn link_directory(link: &Path, target: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            let result = std::process::Command::new("cmd")
                .args(["/c", "mklink", "/J"])
                .arg(link.to_string_lossy().replace('/', "\\"))
                .arg(target.to_string_lossy().replace('/', "\\"))
                .creation_flags(0x08000000)
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "Could not create test junction: {}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
    }
    #[test]
    #[cfg(any(unix, windows))]
    fn linked_roots_and_nested_junctions_cannot_delete_external_files() {
        let fixture = Fixture::new();
        let root = &fixture.0;
        let outside = root.join("outside-plugin-root");
        std::fs::create_dir(&outside).unwrap();
        std::fs::write(outside.join("keep.txt"), "keep").unwrap();
        let plugins = root.join("plugins");
        link_directory(&plugins, &outside);
        assert!(cleanup(root, &json!([])).is_err());
        #[cfg(windows)]
        std::fs::remove_dir(&plugins).unwrap();
        #[cfg(unix)]
        std::fs::remove_file(&plugins).unwrap();
        let orphan = persist(root, &json!([package("example.orphan", "code")])).unwrap();
        let snapshot = root.join(orphan[0]["package"].as_str().unwrap());
        let link = snapshot.join("external");
        link_directory(&link, &outside);
        assert!(cleanup(root, &json!([])).is_err());
        assert!(snapshot.exists());
        assert_eq!(
            std::fs::read_to_string(outside.join("keep.txt")).unwrap(),
            "keep"
        );
        #[cfg(windows)]
        std::fs::remove_dir(link).unwrap();
        #[cfg(unix)]
        std::fs::remove_file(link).unwrap();
        cleanup(root, &json!([])).unwrap();
        assert!(!snapshot.exists());
        assert!(outside.join("keep.txt").exists());
    }
    #[test]
    fn code_metadata_and_permissions_stay_separate_on_disk_and_restore_exactly() {
        let root = std::env::temp_dir().join(format!("dts-plugin-store-{}", dts_core::id()));
        std::fs::create_dir_all(&root).unwrap();
        let original = json!([{"pack":{"schemaVersion":1,"manifest":{"id":"example.test","name":"test","permissions":[{"name":"storage","reason":""}]},"views":[{"id":"main","title":"test","html":"<div></div>","css":"div{}","js":"// user code"}]},"grants":{"permissions":["storage"]},"data":{"note":"kept"},"enabled":true}]);
        let registry = persist(&root, &original).unwrap();
        assert!(registry[0].get("pack").is_none());
        let folder = root.join(registry[0]["package"].as_str().unwrap());
        let metadata = std::fs::read_to_string(folder.join("manifest.json")).unwrap();
        assert!(!metadata.contains("permissions"));
        assert!(!metadata.contains("// user code"));
        assert!(folder.join("permissions.json").exists());
        assert_eq!(expand(&root, &registry).unwrap(), original);
        let empty = persist(&root, &json!([])).unwrap();
        assert_eq!(expand(&root, &empty).unwrap(), json!([]));
        assert_eq!(expand(&root, &original).unwrap(), original);
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("dts-plugin-store-")
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
