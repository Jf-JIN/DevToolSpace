pub use dts_core::{SshAuth as Auth, SshConfig as Config};
use russh::{
    client,
    keys::{
        HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate,
        agent::{AgentIdentity, client::AgentClient},
    },
};
use std::{
    collections::HashMap,
    sync::{Arc, RwLock},
    time::Duration,
};
use tokio::sync::{Mutex, OwnedSemaphorePermit, Semaphore};
use zeroize::Zeroizing;
struct Handler {
    expected: Option<String>,
    observed: Arc<Mutex<Option<String>>>,
}
impl client::Handler for Handler {
    type Error = russh::Error;
    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        // A certificate never adds CA-based trust: the underlying host key must
        // still match the exact fingerprint the user pinned.
        let actual = key.public_key().fingerprint(HashAlg::Sha256).to_string();
        *self.observed.lock().await = Some(actual.clone());
        Ok(self.expected.as_ref() == Some(&actual))
    }
}
fn settings() -> Arc<client::Config> {
    let mut config = client::Config::default();
    config.keepalive_interval = Some(Duration::from_secs(30));
    Arc::new(config)
}
fn validate_host(host: &str, port: u16) -> Result<(), String> {
    if host.is_empty()
        || host.len() > 255
        || host
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '/' || c == '\\')
        || port == 0
    {
        Err("SSH 主机或端口无效".into())
    } else {
        Ok(())
    }
}
pub async fn probe(host: String, port: u16) -> Result<String, String> {
    validate_host(&host, port)?;
    let observed = Arc::new(Mutex::new(None));
    let handler = Handler {
        expected: None,
        observed: observed.clone(),
    };
    let result = tokio::time::timeout(
        Duration::from_secs(15),
        client::connect(settings(), (host.as_str(), port), handler),
    )
    .await;
    let fingerprint = observed.lock().await.clone();
    fingerprint.ok_or_else(|| match result {
        Err(_) => "SSH 握手超时".into(),
        Ok(Err(e)) => e.to_string(),
        Ok(Ok(_)) => "服务器未提供主机指纹".into(),
    })
}
struct Entry {
    config: Config,
    session: Mutex<client::Handle<Handler>>,
    permits: Arc<Semaphore>,
}
type Slot = Arc<Mutex<Option<Arc<Entry>>>>;
#[derive(Default)]
pub struct Pool {
    entries: Mutex<HashMap<String, Slot>>,
    transfers: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    passwords: RwLock<HashMap<(String, String, u16, String), Zeroizing<String>>>,
}
impl Pool {
    fn password_key(config: &Config) -> (String, String, u16, String) {
        (
            config.config_id.clone(),
            config.host.clone(),
            config.port,
            config.username.clone(),
        )
    }
    pub fn set_password(&self, config: &Config, password: String) -> Result<(), String> {
        validate_host(&config.host, config.port)?;
        if config.config_id.is_empty()
            || config.username.trim().is_empty()
            || password.len() > 65536
            || password.contains('\0')
        {
            return Err("服务器或密码格式无效".into());
        }
        let mut passwords = self.passwords.write().unwrap_or_else(|e| e.into_inner());
        let key = Self::password_key(config);
        if password.is_empty() {
            passwords.remove(&key);
        } else {
            passwords.insert(key, Zeroizing::new(password));
        }
        Ok(())
    }
    pub fn has_password(&self, config: &Config) -> bool {
        self.passwords
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .contains_key(&Self::password_key(config))
    }
    fn password(&self, config: &Config) -> Option<Zeroizing<String>> {
        self.passwords
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&Self::password_key(config))
            .cloned()
    }
    /// Serialize transfers to a host. Concurrent command channels remain available.
    pub async fn transfer_guard(&self, config: &Config) -> tokio::sync::OwnedMutexGuard<()> {
        let key = format!("{}:{}:{}", config.username, config.host, config.port);
        let lock = self.transfers.lock().await.entry(key).or_default().clone();
        lock.lock_owned().await
    }
    async fn entry(&self, config: Config) -> Result<Arc<Entry>, String> {
        validate_host(&config.host, config.port)?;
        if config.config_id.is_empty()
            || config.username.trim().is_empty()
            || config.username.contains(['\0', '\r', '\n'])
            || !config.host_key_sha256.starts_with("SHA256:")
            || !(1..=128).contains(&config.max_concurrent)
        {
            return Err("SSH 配置或指纹无效, 请先核实主机指纹".into());
        }
        let slot = {
            let mut entries = self.entries.lock().await;
            if entries.len() >= 128 && !entries.contains_key(&config.config_id) {
                return Err("SSH 连接配置数量达到 128, 请重启应用清理空闲连接".into());
            }
            entries.entry(config.config_id.clone()).or_default().clone()
        };
        let mut slot = slot.lock().await;
        if let Some(entry) = slot.as_ref() {
            if entry.config == config && !entry.session.lock().await.is_closed() {
                return Ok(entry.clone());
            }
            if entry.permits.available_permits() != entry.config.max_concurrent {
                return Err("服务器仍有活动任务, 请结束后更改连接配置".into());
            }
        }
        let session = tokio::time::timeout(
            Duration::from_secs(30),
            connect(config.clone(), self.password(&config)),
        )
        .await
        .map_err(|_| "SSH 连接或认证超时")??;
        let entry = Arc::new(Entry {
            permits: Arc::new(Semaphore::new(config.max_concurrent)),
            session: Mutex::new(session),
            config,
        });
        *slot = Some(entry.clone());
        Ok(entry)
    }
    pub async fn channel(
        &self,
        config: Config,
    ) -> Result<(russh::Channel<client::Msg>, OwnedSemaphorePermit), String> {
        let entry = self.entry(config).await?;
        let permit = entry
            .permits
            .clone()
            .acquire_owned()
            .await
            .map_err(|e| e.to_string())?;
        let channel = tokio::time::timeout(
            Duration::from_secs(15),
            entry.session.lock().await.channel_open_session(),
        )
        .await
        .map_err(|_| "SSH 通道打开超时")?
        .map_err(|e| e.to_string())?;
        Ok((channel, permit))
    }
    pub async fn test(&self, config: Config) -> Result<(), String> {
        validate_host(&config.host, config.port)?;
        if !config.host_key_sha256.starts_with("SHA256:") {
            return Err("请先核实主机密钥指纹".into());
        }
        // A test uses a fresh connection, never an already authenticated pool entry.
        let session = tokio::time::timeout(
            Duration::from_secs(30),
            connect(config.clone(), self.password(&config)),
        )
        .await
        .map_err(|_| "SSH 连接或认证超时")??;
        let result = tokio::time::timeout(Duration::from_secs(15), session.channel_open_session())
            .await
            .map_err(|_| "SSH 测试通道超时")?
            .map_err(|e| e.to_string());
        let result = match result {
            Ok(channel) => channel.close().await.map_err(|e| e.to_string()),
            Err(error) => Err(error),
        };
        let _ = session
            .disconnect(
                russh::Disconnect::ByApplication,
                "Connection test finished",
                "",
            )
            .await;
        result
    }
    pub async fn disconnect(&self) {
        let slots: Vec<_> = self.entries.lock().await.values().cloned().collect();
        for slot in slots {
            if let Some(entry) = slot.lock().await.take() {
                let _ = entry
                    .session
                    .lock()
                    .await
                    .disconnect(russh::Disconnect::ByApplication, "Application closing", "")
                    .await;
            }
        }
    }
}
fn connect(
    config: Config,
    password: Option<Zeroizing<String>>,
) -> std::pin::Pin<
    Box<dyn std::future::Future<Output = Result<client::Handle<Handler>, String>> + Send>,
> {
    Box::pin(async move {
        let observed = Arc::new(Mutex::new(None));
        let handler = Handler {
            expected: Some(config.host_key_sha256.clone()),
            observed: observed.clone(),
        };
        let mut session =
            match client::connect(settings(), (config.host.as_str(), config.port), handler).await {
                Ok(s) => s,
                Err(e) => {
                    let actual = observed.lock().await.clone();
                    return Err(match actual {
                        Some(a) if a != config.host_key_sha256 => {
                            format!("服务器主机指纹已变化: {a}; 请重新核实")
                        }
                        _ => e.to_string(),
                    });
                }
            };
        // Credentials are used only after russh accepts the exact pinned host key.
        let authenticated = match &config.auth {
            Auth::Password => {
                let password =
                    password.ok_or("请在服务器设置中输入密码; 密码仅保留在本次应用会话中")?;
                session
                    .authenticate_password(config.username.clone(), password.as_str())
                    .await
                    .map_err(|e| e.to_string())?
                    .success()
            }
            Auth::PasswordEnv(name) => {
                if name.is_empty() || name.contains(['\0', '=']) {
                    return Err("密码环境变量名称无效".into());
                }
                let password =
                    std::env::var(name).map_err(|_| format!("密码环境变量 {name} 不存在"))?;
                session
                    .authenticate_password(config.username.clone(), password)
                    .await
                    .map_err(|e| e.to_string())?
                    .success()
            }
            Auth::PrivateKeyFile(path) => {
                let path = path.clone();
                let key =
                    tokio::task::spawn_blocking(move || russh::keys::load_secret_key(path, None))
                        .await
                        .map_err(|e| e.to_string())?
                        .map_err(|e| format!("无法读取私钥(加密私钥可先加载到 SSH Agent): {e}"))?;
                let hash = session
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|e| e.to_string())?
                    .flatten();
                session
                    .authenticate_publickey(
                        config.username.clone(),
                        PrivateKeyWithHashAlg::new(Arc::new(key), hash),
                    )
                    .await
                    .map_err(|e| e.to_string())?
                    .success()
            }
            Auth::Agent => {
                #[cfg(unix)]
                let agent = AgentClient::connect_env()
                    .await
                    .map_err(|e| format!("SSH Agent 不可用: {e}"))?;
                #[cfg(unix)]
                let accepted =
                    authenticate_agent(agent, &mut session, config.username.clone()).await?;
                #[cfg(windows)]
                let accepted = match AgentClient::connect_named_pipe(
                    std::env::var_os("SSH_AUTH_SOCK")
                        .unwrap_or(r"\\.\pipe\openssh-ssh-agent".into()),
                )
                .await
                {
                    Ok(agent) => {
                        authenticate_agent(agent, &mut session, config.username.clone()).await.map_err(|e|format!("OpenSSH Agent 读取失败: {e}; 请确认服务已启动并使用 ssh-add 加载私钥"))?
                    }
                    Err(_) => {
                        let agent = AgentClient::connect_pageant().await.map_err(|e|format!("SSH Agent 不可用: 未连接 OpenSSH Agent, Pageant 也无法连接({e}). 请启动 ssh-agent 并使用 ssh-add 加载私钥, 或改用私钥文件 / 密码"))?;
                        authenticate_agent(
                            agent,
                            &mut session,
                            config.username.clone(),
                        )
                        .await.map_err(|e|format!("SSH Agent 不可用: 未连接 OpenSSH Agent, Pageant 也未提供密钥({e}). 请启动 ssh-agent 并使用 ssh-add 加载私钥, 或改用私钥文件 / 密码"))?
                    }
                };
                accepted
            }
        };
        if !authenticated {
            return Err("SSH 认证被拒绝, 请检查用户名和认证方式".into());
        }
        Ok(session)
    })
}
async fn authenticate_agent<
    S: russh::keys::agent::client::AgentStream + Send + Sync + Unpin + 'static,
>(
    mut agent: AgentClient<S>,
    session: &mut client::Handle<Handler>,
    username: String,
) -> Result<bool, String> {
    let keys = agent
        .request_identities()
        .await
        .map_err(|e| e.to_string())?;
    if keys.is_empty() {
        return Err("Agent 中没有私钥; 请先运行 ssh-add <私钥路径>, 并用 ssh-add -l 确认".into());
    }
    let hash = session
        .best_supported_rsa_hash()
        .await
        .map_err(|e| e.to_string())?
        .flatten();
    for identity in keys {
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                session
                    .authenticate_publickey_with(username.clone(), key, hash, &mut agent)
                    .await
            }
            AgentIdentity::Certificate { certificate, .. } => {
                session
                    .authenticate_certificate_with(username.clone(), certificate, hash, &mut agent)
                    .await
            }
        };
        if result.map_err(|e| e.to_string())?.success() {
            return Ok(true);
        }
    }
    Ok(false)
}
