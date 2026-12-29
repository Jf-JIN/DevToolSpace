use serde_json::{Value, json};
use std::path::{Path, PathBuf};
const MAX_BYTES: usize = 1024 * 1024;
pub(crate) fn validate(pack: &Value) -> Result<String, String> {
    if pack["schemaVersion"] != 1 { return Err("语言包格式版本无效".into()); }
    let code = pack["id"].as_str().ok_or("语言包缺少 id")?;
    if code.len() > 64 || code.is_empty() || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') || !code.as_bytes()[0].is_ascii_alphabetic() { return Err("语言包 ID 无效".into()); }
    if ["zh-CN", "en-US"].iter().any(|id| code.eq_ignore_ascii_case(id)) { return Err("不能覆盖内置语言包".into()); }
    for key in ["name", "nativeName"] { if pack[key].as_str().is_none_or(|v| v.trim().is_empty() || v.len() > 200) { return Err(format!("语言包 {key} 无效")); } }
    if !matches!(pack["direction"].as_str(), None | Some("ltr") | Some("rtl")) { return Err("文字方向无效".into()); }
    let messages = pack["messages"].as_object().ok_or("语言包 messages 应为对象")?;
    if messages.len() > 4096 || messages.iter().any(|(k,v)| k.len() > 8192 || v.as_str().is_none_or(|s| s.len() > 8192)) { return Err("语言包条目无效或过大".into()); }
    if serde_json::to_vec(pack).map_err(|e| e.to_string())?.len() > MAX_BYTES { return Err("语言包超过 1 MiB".into()); }
    Ok(code.to_string())
}
pub(crate) fn files(root: &Path) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    let folder = root.join("languages"); if !folder.exists() { return Ok(vec![]); }
    let base = root.canonicalize().map_err(|e| e.to_string())?;
    if !folder.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("语言包目录越界".into()); }
    let mut result = Vec::new();
    for entry in std::fs::read_dir(&folder).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?; let p = entry.path();
        if p.extension().and_then(|v| v.to_str()) != Some("json") || entry.file_name().to_string_lossy().contains(".backup-") { continue; }
        if !p.canonicalize().map_err(|e| e.to_string())?.starts_with(&base) { return Err("语言包文件越界".into()); }
        if entry.metadata().map_err(|e| e.to_string())?.len() > MAX_BYTES as u64 { return Err("语言包超过 1 MiB".into()); }
        result.push((PathBuf::from("languages").join(entry.file_name()), std::fs::read(&p).map_err(|e| e.to_string())?));
        if result.len() > 64 { return Err("最多加载 64 个扩展语言包".into()); }
    }
    result.sort_by(|a,b| a.0.cmp(&b.0)); Ok(result)
}
#[tauri::command]
pub async fn list_language_packs() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let root = crate::app_storage::active_paths()?.config_dir; let mut packs = Vec::new(); let mut warnings = Vec::new(); let mut ids = std::collections::BTreeSet::new();
        for (file, bytes) in files(&root)? {
            let parsed = serde_json::from_slice::<Value>(&bytes).map_err(|e| e.to_string()).and_then(|v| { validate(&v)?; Ok(v) });
            match parsed { Ok(pack) => { if ids.insert(pack["id"].as_str().unwrap().to_ascii_lowercase()) { packs.push(pack); } else { warnings.push(format!("重复语言包: {}",file.display())); } }, Err(e) => warnings.push(format!("{}: {e}", file.display())) }
        }
        Ok(json!({"packs":packs,"warnings":warnings}))
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn install_language_pack(pack: Value) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let id = validate(&pack)?; let root = crate::app_storage::active_paths()?.config_dir; let folder = root.join("languages");
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        if !folder.canonicalize().map_err(|e| e.to_string())?.starts_with(root.canonicalize().map_err(|e| e.to_string())?) { return Err("语言包目录越界".into()); }
        let mut destination = folder.join(format!("{id}.json"));
        let mut found = false;
        for (relative, bytes) in files(&root)? {
            if let Ok(existing) = serde_json::from_slice::<Value>(&bytes) {
                if existing["id"].as_str().is_some_and(|v| v.eq_ignore_ascii_case(&id)) {
                    if found { return Err("同一 ID 存在多个语言包, 请先清理重复文件. ".into()); }
                    destination = root.join(relative); found = true;
                }
            }
        }
        if destination.exists() && !destination.canonicalize().map_err(|e| e.to_string())?.starts_with(folder.canonicalize().map_err(|e| e.to_string())?) { return Err("语言包文件越界".into()); }
        crate::app_storage::write_atomic(&destination, &serde_json::to_vec_pretty(&pack).map_err(|e| e.to_string())?)
    }).await.map_err(|e| e.to_string())?
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn validate_text_only_packs() {
        let mut v=json!({"schemaVersion":1,"id":"fr-FR","name":"French","nativeName":"Français","messages":{"Save":"Enregistrer"}});
        assert_eq!(validate(&v).unwrap(),"fr-FR"); v["id"]="../escape".into(); assert!(validate(&v).is_err());
        v["id"]="en-US".into(); assert!(validate(&v).is_err()); v["id"]="fr-FR".into();v["messages"]["Save"]=json!({"html":"bad"});assert!(validate(&v).is_err());
    }
}
