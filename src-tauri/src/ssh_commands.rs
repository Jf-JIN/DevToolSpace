use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{State, WebviewWindow};
use tokio_util::sync::CancellationToken;
#[derive(Default)]
pub struct Requests {
    entries: Mutex<HashMap<String, (Instant, CancellationToken)>>,
}
pub struct Request {
    id: String,
    requests: Arc<Requests>,
    token: CancellationToken,
}
impl Drop for Request {
    fn drop(&mut self) {
        self.requests
            .entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id);
    }
}
impl Requests {
    fn begin(self: &Arc<Self>, id: String) -> Result<Request, String> {
        if id.len() > 100
            || id.is_empty()
            || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        {
            return Err("连接请求 ID 无效".into());
        }
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(120));
        if let Some((_, token)) = entries.get(&id) {
            return Err(if token.is_cancelled() {
                "连接测试已取消"
            } else {
                "连接请求重复"
            }
            .into());
        }
        if entries.len() >= 128 {
            return Err("连接请求过多, 请稍后重试".into());
        }
        let token = CancellationToken::new();
        entries.insert(id.clone(), (Instant::now(), token.clone()));
        Ok(Request {
            id,
            requests: self.clone(),
            token,
        })
    }
    fn cancel(&self, id: &str) {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        entries.retain(|_, (at, _)| at.elapsed() < Duration::from_secs(120));
        if entries.len() < 128 || entries.contains_key(id) {
            entries
                .entry(id.into())
                .or_insert_with(|| (Instant::now(), CancellationToken::new()))
                .1
                .cancel();
        }
    }
}
fn main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("仅主窗口可以操作 SSH 连接".into())
    }
}
#[tauri::command]
pub async fn ssh_probe(
    window: WebviewWindow,
    host: String,
    port: u16,
    request_id: String,
    requests: State<'_, Arc<Requests>>,
) -> Result<String, String> {
    main(&window)?;
    let request = requests.inner().begin(request_id)?;
    tokio::select! {biased;_ = request.token.cancelled()=>Err("获取指纹已取消".into()),result=transport::probe(host,port)=>result}
}
#[tauri::command]
pub async fn ssh_test(
    window: WebviewWindow,
    config: transport::Config,
    request_id: String,
    requests: State<'_, Arc<Requests>>,
    backend: State<'_, Arc<service::Backend>>,
) -> Result<(), String> {
    main(&window)?;
    let request = requests.inner().begin(request_id)?;
    tokio::select! {biased;_ = request.token.cancelled()=>Err("连接测试已取消".into()),result=backend.pool.test(config)=>result}
}
#[tauri::command]
pub async fn ssh_cancel(
    window: WebviewWindow,
    request_id: String,
    requests: State<'_, Arc<Requests>>,
) -> Result<(), String> {
    main(&window)?;
    if request_id.len() > 100 {
        return Err("连接请求 ID 无效".into());
    }
    requests.cancel(&request_id);
    Ok(())
}
#[tauri::command]
pub async fn ssh_set_password(
    window: WebviewWindow,
    config: transport::Config,
    password: String,
    backend: State<'_, Arc<service::Backend>>,
) -> Result<(), String> {
    main(&window)?;
    backend.pool.set_password(&config, password)
}
#[tauri::command]
pub async fn ssh_password_status(
    window: WebviewWindow,
    config: transport::Config,
    backend: State<'_, Arc<service::Backend>>,
) -> Result<bool, String> {
    main(&window)?;
    Ok(backend.pool.has_password(&config))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_before_registration_cannot_miss_a_request() {
        let requests = Arc::new(Requests::default());
        requests.cancel("early");
        assert!(requests.begin("early".into()).is_err());
        let active = requests.begin("active".into()).unwrap();
        requests.cancel("active");
        assert!(active.token.is_cancelled());
        drop(active);
        assert!(!requests.entries.lock().unwrap().contains_key("active"));
    }
}
