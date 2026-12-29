//! Secrets are isolated by plugin ID. Only a random wrapping key lives in the
//! OS credential store; the per-plugin file contains authenticated ciphertext.
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Payload},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use zeroize::{Zeroize, Zeroizing};

const SERVICE: &str = "com.jjf.devtoolspace.plugin-vault.v1";
const LIMIT: usize = 64 * 1024;
const DIRECTORY: &str = "plugin-secrets";

fn random_fill(bytes: &mut [u8]) -> Result<(), String> {
    getrandom::fill(bytes).map_err(|e| format!("无法访问系统安全随机源: {e}"))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Operation {
    Get,
    Set,
    Remove,
}

fn identifier(text: &str) -> Result<(), String> {
    if text.is_empty()
        || text.len() > 100
        || !text.as_bytes()[0].is_ascii_alphanumeric()
        || !text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err("安全存储标识无效".into());
    }
    Ok(())
}

fn record_id(record: &Value) -> Option<&str> {
    record
        .get("id")
        .and_then(Value::as_str)
        .or_else(|| record.pointer("/pack/manifest/id").and_then(Value::as_str))
}

fn authorize(root: &Path, plugin: &str) -> Result<(), String> {
    identifier(plugin)?;
    let path = root.join("plugins.json");
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024 {
        return Err("插件索引过大".into());
    }
    let registry: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|_| "插件索引格式无效")?;
    let records = registry.as_array().ok_or("插件索引格式无效")?;
    let matches: Vec<_> = records
        .iter()
        .filter(|record| record_id(record) == Some(plugin))
        .collect();
    if matches.len() != 1 {
        return Err("插件未安装或索引无效".into());
    }
    let record = matches[0];
    if record["enabled"].as_bool() != Some(true)
        || !record
            .pointer("/grants/permissions")
            .and_then(Value::as_array)
            .is_some_and(|permissions| {
                permissions
                    .iter()
                    .any(|p| p.as_str() == Some("storage.secrets"))
            })
    {
        return Err("插件未启用或尚未授权系统安全存储".into());
    }
    Ok(())
}

trait Keychain {
    fn get(&self, plugin: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    fn set(&self, plugin: &str, key: &[u8]) -> Result<(), String>;
    fn remove(&self, plugin: &str) -> Result<(), String>;
}
struct SystemKeychain;
fn keychain_error(error: impl std::fmt::Display) -> String {
    format!(
        "系统凭据库不可用：{error}。Linux 桌面需要已解锁的 Secret Service（如 GNOME Keyring）；不会回退到明文存储。"
    )
}
#[cfg(any(windows, target_os = "linux", target_os = "macos"))]
impl Keychain for SystemKeychain {
    fn get(&self, plugin: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        match keyring::Entry::new(SERVICE, plugin)
            .map_err(keychain_error)?
            .get_secret()
        {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(keychain_error(error)),
        }
    }
    fn set(&self, plugin: &str, key: &[u8]) -> Result<(), String> {
        keyring::Entry::new(SERVICE, plugin)
            .map_err(keychain_error)?
            .set_secret(key)
            .map_err(keychain_error)
    }
    fn remove(&self, plugin: &str) -> Result<(), String> {
        match keyring::Entry::new(SERVICE, plugin)
            .map_err(keychain_error)?
            .delete_credential()
        {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(keychain_error(error)),
        }
    }
}
#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
impl Keychain for SystemKeychain {
    fn get(&self, _: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Err("当前平台不支持系统凭据库".into())
    }
    fn set(&self, _: &str, _: &[u8]) -> Result<(), String> {
        Err("当前平台不支持系统凭据库".into())
    }
    fn remove(&self, _: &str) -> Result<(), String> {
        Err("当前平台不支持系统凭据库".into())
    }
}

#[derive(Deserialize, Serialize)]
struct Envelope {
    version: u8,
    nonce: String,
    ciphertext: String,
}
struct Secrets(BTreeMap<String, String>);
impl Drop for Secrets {
    fn drop(&mut self) {
        for secret in self.0.values_mut() {
            secret.zeroize();
        }
    }
}

fn regular(path: &Path, directory: bool) -> Result<(), String> {
    let metadata = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("安全存储不接受重解析点".into());
        }
    }
    if metadata.file_type().is_symlink()
        || (directory && !metadata.is_dir())
        || (!directory && !metadata.is_file())
    {
        return Err("安全存储路径类型无效或包含链接".into());
    }
    Ok(())
}
fn directory(root: &Path, create: bool) -> Result<PathBuf, String> {
    let path = root.join(DIRECTORY);
    if !path.try_exists().map_err(|e| e.to_string())? {
        if !create {
            return Ok(path);
        }
        fs::create_dir(&path).map_err(|e| e.to_string())?;
    }
    regular(&path, true)?;
    #[cfg(unix)]
    if create {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    Ok(path)
}
fn vault_path(root: &Path, plugin: &str, create: bool) -> Result<PathBuf, String> {
    identifier(plugin)?;
    let path = directory(root, create)?.join(format!("{plugin}.json"));
    if path.try_exists().map_err(|e| e.to_string())? {
        regular(&path, false)?;
    }
    Ok(path)
}
fn cipher(key: &[u8]) -> Result<Aes256Gcm, String> {
    Aes256Gcm::new_from_slice(key).map_err(|_| "系统凭据库中的保险箱密钥无效".into())
}
fn aad(plugin: &str) -> Vec<u8> {
    format!("DevToolSpace/plugin-secrets/v1/{plugin}").into_bytes()
}

fn read(root: &Path, plugin: &str, keys: &dyn Keychain) -> Result<Secrets, String> {
    let path = vault_path(root, plugin, false)?;
    if !path.exists() {
        return Ok(Secrets(BTreeMap::new()));
    }
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > (LIMIT * 3) as u64 {
        return Err("安全存储文件过大".into());
    }
    let value: Envelope = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|_| "安全存储格式无效")?;
    let nonce = hex::decode(value.nonce).map_err(|_| "安全存储 nonce 无效")?;
    let ciphertext = hex::decode(value.ciphertext).map_err(|_| "安全存储密文无效")?;
    if value.version != 1 || nonce.len() != 12 || ciphertext.len() > LIMIT + 16 {
        return Err("安全存储版本或内容无效".into());
    }
    let aead_nonce = Nonce::try_from(nonce.as_slice()).map_err(|_| "安全存储 nonce 无效")?;
    let key = keys
        .get(plugin)?
        .ok_or("此设备的系统凭据库中没有对应密钥，无法解密已有模板；请在原设备恢复。")?;
    let plaintext = Zeroizing::new(
        cipher(&key)?
            .decrypt(
                &aead_nonce,
                Payload {
                    msg: &ciphertext,
                    aad: &aad(plugin),
                },
            )
            .map_err(|_| "安全存储校验失败，密钥不匹配或文件已损坏")?,
    );
    let map: BTreeMap<String, String> =
        serde_json::from_slice(&plaintext).map_err(|_| "安全存储内容无效")?;
    Ok(Secrets(map))
}

fn write(root: &Path, plugin: &str, secrets: &Secrets, keys: &dyn Keychain) -> Result<(), String> {
    let path = vault_path(root, plugin, true)?;
    let plaintext = Zeroizing::new(serde_json::to_vec(&secrets.0).map_err(|e| e.to_string())?);
    if plaintext.len() > LIMIT || secrets.0.len() > 128 {
        return Err("此插件安全存储超过 64 KiB 或 128 个条目".into());
    }
    let key = match keys.get(plugin)? {
        Some(key) => key,
        None => {
            let mut key = Zeroizing::new(vec![0u8; 32]);
            random_fill(&mut key)?;
            keys.set(plugin, &key)?;
            key
        }
    };
    let mut nonce = [0u8; 12];
    random_fill(&mut nonce)?;
    let aead_nonce = Nonce::from(nonce);
    let encrypted = cipher(&key)?
        .encrypt(
            &aead_nonce,
            Payload {
                msg: &plaintext,
                aad: &aad(plugin),
            },
        )
        .map_err(|_| "安全存储加密失败")?;
    let content = serde_json::to_vec(&Envelope {
        version: 1,
        nonce: hex::encode(nonce),
        ciphertext: hex::encode(encrypted),
    })
    .map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("{}.tmp", dts_core::id()));
    let result = (|| -> Result<(), String> {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|e| e.to_string())?;
        file.write_all(&content).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        fs::rename(&temporary, &path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

fn operate(
    root: &Path,
    plugin: &str,
    key: &str,
    operation: Operation,
    value: Option<String>,
    keys: &dyn Keychain,
) -> Result<Option<String>, String> {
    identifier(plugin)?;
    identifier(key)?;
    let mut secrets = read(root, plugin, keys)?;
    match operation {
        Operation::Get => Ok(secrets.0.get(key).cloned()),
        Operation::Set => {
            let value = value.ok_or("缺少秘密值")?;
            if value.len() > 16 * 1024 {
                return Err("单条秘密值超过 16 KiB".into());
            }
            if let Some(mut old) = secrets.0.insert(key.into(), value) {
                old.zeroize();
            }
            write(root, plugin, &secrets, keys)?;
            Ok(None)
        }
        Operation::Remove => {
            if let Some(mut removed) = secrets.0.remove(key) {
                removed.zeroize();
                // Keep the per-plugin wrapping key until uninstall, including
                // when the map is empty. This makes retries atomic and safe.
                write(root, plugin, &secrets, keys)?;
            }
            Ok(None)
        }
    }
}

#[tauri::command]
pub async fn plugin_secret(
    window: tauri::WebviewWindow,
    plugin_id: String,
    key: String,
    operation: Operation,
    value: Option<String>,
) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("安全存储只能通过主窗口的授权插件桥调用".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        crate::app_storage::with_storage_paths(|paths| {
            authorize(&paths.config_dir, &plugin_id)?;
            operate(
                &paths.config_dir,
                &plugin_id,
                &key,
                operation,
                value,
                &SystemKeychain,
            )
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ciphertext follows configuration-directory changes; OS credentials remain
/// bound to this user account and are never copied into the configuration.
pub(crate) fn files(root: &Path) -> Result<Vec<(PathBuf, Vec<u8>)>, String> {
    let folder = directory(root, false)?;
    if !folder.exists() {
        return Ok(vec![]);
    }
    let mut files = vec![];
    for entry in fs::read_dir(folder).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().and_then(|v| v.to_str()) != Some("json") {
            continue;
        }
        regular(&path, false)?;
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > (LIMIT * 3) as u64 {
            return Err("安全存储文件过大".into());
        }
        files.push((
            PathBuf::from(DIRECTORY).join(path.file_name().ok_or("无效保险箱路径")?),
            fs::read(path).map_err(|e| e.to_string())?,
        ));
    }
    Ok(files)
}

pub(crate) fn cleanup(root: &Path, registry: &Value) -> Result<(), String> {
    cleanup_with(root, registry, &SystemKeychain)
}
fn cleanup_with(root: &Path, registry: &Value, keys: &dyn Keychain) -> Result<(), String> {
    let records = registry
        .as_array()
        .ok_or("插件索引无效，取消安全存储清理")?;
    let mut installed = BTreeSet::new();
    for record in records {
        let id = record_id(record).ok_or("插件索引缺少 ID，取消安全存储清理")?;
        identifier(id)?;
        installed.insert(id);
    }
    for (relative, _) in files(root)? {
        let id = relative
            .file_stem()
            .and_then(|v| v.to_str())
            .ok_or("无效保险箱文件名")?;
        if id.contains(".backup-") || installed.contains(id) {
            continue;
        }
        identifier(id)?;
        keys.remove(id)?;
        fs::remove_file(root.join(relative)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::cell::{Cell, RefCell};
    #[derive(Default)]
    struct FakeKeys {
        values: RefCell<BTreeMap<String, Vec<u8>>>,
        fail: Cell<bool>,
    }
    impl Keychain for FakeKeys {
        fn get(&self, id: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
            if self.fail.get() {
                return Err("locked".into());
            }
            Ok(self.values.borrow().get(id).cloned().map(Zeroizing::new))
        }
        fn set(&self, id: &str, value: &[u8]) -> Result<(), String> {
            if self.fail.get() {
                return Err("locked".into());
            }
            self.values.borrow_mut().insert(id.into(), value.to_vec());
            Ok(())
        }
        fn remove(&self, id: &str) -> Result<(), String> {
            if self.fail.get() {
                return Err("locked".into());
            }
            self.values.borrow_mut().remove(id);
            Ok(())
        }
    }
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("dts-secret-test-{}", dts_core::id()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            assert_eq!(self.0.parent(), Some(std::env::temp_dir().as_path()));
            assert!(
                self.0
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("dts-secret-test-")
            );
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn encrypted_roundtrip_and_atomic_updates_do_not_store_plaintext() {
        let root = Temp::new();
        let keys = FakeKeys::default();
        let id = "example.crypto";
        operate(
            &root.0,
            id,
            "one",
            Operation::Set,
            Some("PRIVATE_SECRET_VALUE".into()),
            &keys,
        )
        .unwrap();
        let first = fs::read(vault_path(&root.0, id, false).unwrap()).unwrap();
        assert!(!String::from_utf8_lossy(&first).contains("PRIVATE_SECRET_VALUE"));
        assert_eq!(
            operate(&root.0, id, "one", Operation::Get, None, &keys)
                .unwrap()
                .as_deref(),
            Some("PRIVATE_SECRET_VALUE")
        );
        operate(
            &root.0,
            id,
            "two",
            Operation::Set,
            Some("another".into()),
            &keys,
        )
        .unwrap();
        assert_ne!(
            first,
            fs::read(vault_path(&root.0, id, false).unwrap()).unwrap()
        );
        operate(&root.0, id, "one", Operation::Remove, None, &keys).unwrap();
        assert_eq!(
            operate(&root.0, id, "one", Operation::Get, None, &keys).unwrap(),
            None
        );
        assert_eq!(
            operate(&root.0, id, "two", Operation::Get, None, &keys)
                .unwrap()
                .as_deref(),
            Some("another")
        );
        operate(&root.0, id, "two", Operation::Remove, None, &keys).unwrap();
        assert!(read(&root.0, id, &keys).unwrap().0.is_empty());
        assert_eq!(files(&root.0).unwrap().len(), 1);
    }
    #[test]
    fn tampering_missing_key_and_cross_plugin_ciphertext_fail_closed() {
        let root = Temp::new();
        let keys = FakeKeys::default();
        let id = "example.crypto";
        operate(
            &root.0,
            id,
            "key",
            Operation::Set,
            Some("secret".into()),
            &keys,
        )
        .unwrap();
        let path = vault_path(&root.0, id, false).unwrap();
        let original = fs::read(&path).unwrap();
        let mut envelope: Value = serde_json::from_slice(&original).unwrap();
        let mut bytes = hex::decode(envelope["ciphertext"].as_str().unwrap()).unwrap();
        bytes[0] ^= 1;
        envelope["ciphertext"] = Value::String(hex::encode(bytes));
        fs::write(&path, serde_json::to_vec(&envelope).unwrap()).unwrap();
        assert!(read(&root.0, id, &keys).is_err());
        fs::write(&path, &original).unwrap();
        let key = keys.values.borrow_mut().remove(id).unwrap();
        assert!(
            operate(
                &root.0,
                id,
                "key",
                Operation::Set,
                Some("replacement".into()),
                &keys
            )
            .is_err()
        );
        assert_eq!(original, fs::read(&path).unwrap());
        keys.values.borrow_mut().insert("example.other".into(), key);
        fs::write(
            vault_path(&root.0, "example.other", true).unwrap(),
            &original,
        )
        .unwrap();
        assert!(read(&root.0, "example.other", &keys).is_err());
    }
    #[test]
    fn unavailable_keychain_has_no_plaintext_fallback_and_cleanup_is_scoped() {
        let root = Temp::new();
        let keys = FakeKeys::default();
        keys.fail.set(true);
        assert!(
            operate(
                &root.0,
                "example.crypto",
                "key",
                Operation::Set,
                Some("secret".into()),
                &keys
            )
            .is_err()
        );
        assert!(
            !vault_path(&root.0, "example.crypto", false)
                .unwrap()
                .exists()
        );
        keys.fail.set(false);
        for id in ["example.keep", "example.remove"] {
            operate(
                &root.0,
                id,
                "key",
                Operation::Set,
                Some("secret".into()),
                &keys,
            )
            .unwrap();
        }
        assert!(cleanup_with(&root.0, &json!([{"id":"../escape"}]), &keys).is_err());
        assert_eq!(files(&root.0).unwrap().len(), 2);
        cleanup_with(&root.0, &json!([{"id":"example.keep"}]), &keys).unwrap();
        assert_eq!(files(&root.0).unwrap().len(), 1);
        assert!(keys.values.borrow().contains_key("example.keep"));
        assert!(!keys.values.borrow().contains_key("example.remove"));
    }
    #[test]
    fn native_authorization_checks_enabled_state_permission_and_namespace() {
        let root = Temp::new();
        let file = root.0.join("plugins.json");
        fs::write(&file,serde_json::to_vec(&json!([{"id":"example.crypto","enabled":true,"grants":{"permissions":["storage.secrets"]}}])).unwrap()).unwrap();
        assert!(authorize(&root.0, "example.crypto").is_ok());
        assert!(authorize(&root.0, "other.plugin").is_err());
        assert!(authorize(&root.0, "../escape").is_err());
        fs::write(&file,b"[{\"id\":\"example.crypto\",\"enabled\":false,\"grants\":{\"permissions\":[\"storage.secrets\"]}}]").unwrap();
        assert!(authorize(&root.0, "example.crypto").is_err());
        fs::write(
            &file,
            b"[{\"id\":\"example.crypto\",\"enabled\":true,\"grants\":{\"permissions\":[]}}]",
        )
        .unwrap();
        assert!(authorize(&root.0, "example.crypto").is_err());
    }
    #[test]
    #[ignore = "Explicit opt-in: creates and removes a unique temporary OS credential"]
    fn operating_system_credential_roundtrip() {
        let id = format!("test.{}", dts_core::id());
        let mut key = Zeroizing::new(vec![0u8; 32]);
        random_fill(&mut key).unwrap();
        assert!(SystemKeychain.get(&id).unwrap().is_none());
        SystemKeychain.set(&id, &key).unwrap();
        let actual = SystemKeychain.get(&id);
        // Remove the test entry before asserting the result, even if a read failed.
        let cleanup = SystemKeychain.remove(&id);
        assert_eq!(&**actual.unwrap().unwrap(), &**key);
        cleanup.unwrap();
        assert!(SystemKeychain.get(&id).unwrap().is_none());
    }
}
