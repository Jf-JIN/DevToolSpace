use dts_core::TextMap;
use runtime::session::{Emit, Output, ProcessSpec};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;
pub async fn local() -> Result<Value, String> {
    let candidates = tokio::task::spawn_blocking(|| {
        let names = [
            "cmd",
            "powershell",
            "pwsh",
            "sh",
            "bash",
            "dash",
            "zsh",
            "fish",
            "ash",
            "ksh",
            "csh",
            "tcsh",
            "nu",
            "python",
            "python3",
            "node",
            "deno",
            "bun",
            "java",
            "ruby",
            "perl",
            "lua",
            "php",
        ];
        let dirs: Vec<_> = std::env::var_os("PATH")
            .map(|v| {
                std::env::split_paths(&v)
                    .filter(|p| p.is_absolute())
                    .take(1024)
                    .collect()
            })
            .unwrap_or_default();
        let mut result = Vec::new();
        for name in names {
            let mut seen = std::collections::BTreeSet::new();
            for dir in &dirs {
                let path = dir.join(if cfg!(windows) {
                    format!("{name}.exe")
                } else {
                    name.into()
                });
                if path.is_file() && path.metadata().is_ok_and(|m| m.len() > 0) {
                    let key = if cfg!(windows) {
                        path.to_string_lossy().to_lowercase()
                    } else {
                        path.to_string_lossy().to_string()
                    };
                    if seen.insert(key) {
                        result.push((name.to_string(), path));
                    }
                }
            }
            if seen.is_empty() {
                result.push((name.into(), PathBuf::new()));
            }
        }
        result.truncate(128);
        result
    })
    .await
    .map_err(|e| e.to_string())?;
    let mut tasks = tokio::task::JoinSet::new();
    let permits = Arc::new(tokio::sync::Semaphore::new(8));
    for (name, path) in candidates {
        let permits = permits.clone();
        tasks.spawn(async move {
            if path.as_os_str().is_empty() {
                return json!({"name":name,"path":null,"version":null,"available":false});
            }
            let _permit = permits.acquire_owned().await;
            let args = match name.as_str() {
                "cmd" => vec!["/D", "/C", "ver"],
                "powershell" | "pwsh" => vec![
                    "-NoProfile",
                    "-Command",
                    "$PSVersionTable.PSVersion.ToString()",
                ],
                "java" => vec!["-version"],
                _ => vec!["--version"],
            }
            .into_iter()
            .map(str::to_string)
            .collect();
            let result = executor::capture(
                ProcessSpec {
                    program: path.clone(),
                    args,
                    cwd: None,
                    env: TextMap::new(),
                    interactive: false,
                    password: false,
                    timeout: Duration::from_secs(2),
                },
                CancellationToken::new(),
            )
            .await;
            let version = result.ok().and_then(|(outcome, out, err)| {
                if outcome.success() {
                    let line = if out.trim().is_empty() { err } else { out };
                    line.lines()
                        .find(|s| !s.trim().is_empty())
                        .map(|s| s.trim().chars().take(200).collect::<String>())
                } else {
                    None
                }
            });
            json!({"name":name,"path":path.to_string_lossy(),"version":version,"available":true})
        });
    }
    let mut result = Vec::new();
    while let Some(entry) = tasks.join_next().await {
        result.push(entry.map_err(|e| e.to_string())?);
    }
    result.sort_by_key(|v| {
        (
            v["name"].as_str().unwrap_or("").to_string(),
            v["path"].as_str().unwrap_or("").to_string(),
        )
    });
    Ok(result.into())
}
pub async fn remote(pool: &transport::Pool, config: dts_core::SshConfig) -> Result<Value, String> {
    let linux = format!(
        "sh -c {}",
        utils::quote_sh(include_str!("../../../scripts/probe_linux_environment.sh"))
    );
    let windows = transport::command::powershell_command(
        "powershell.exe",
        include_str!("../../../scripts/probe_win_environment.ps1"),
    )?;
    let mut errors = Vec::new();
    for command in [linux, windows] {
        let output = Arc::new(Mutex::new(String::new()));
        let captured = output.clone();
        let abort = CancellationToken::new();
        let stop = abort.clone();
        let emit: Emit = Arc::new(move |event| {
            if let Output::Text(dts_core::LogStream::Stdout, text) = event {
                let mut out = captured.lock().unwrap_or_else(|e| e.into_inner());
                if out.len() + text.len() > 262144 {
                    stop.cancel();
                } else {
                    out.push_str(&text);
                }
            }
        });
        let (_tx, rx) = tokio::sync::mpsc::channel(1);
        let result = transport::command::execute(
            pool,
            config.clone(),
            command,
            false,
            false,
            20,
            rx,
            abort,
            emit,
            Arc::new(Mutex::new(Vec::new())),
        )
        .await;
        match result {
            Ok(outcome) if outcome.success() => {
                let out = output.lock().unwrap_or_else(|e| e.into_inner());
                let parsed: Value = serde_json::from_str(out.trim_start_matches('\u{feff}'))
                    .map_err(|e| format!("远端探针未返回有效 JSON: {e}"))?;
                return Ok(if parsed.is_array() {
                    parsed
                } else {
                    json!([parsed])
                });
            }
            Ok(outcome) => errors.push(outcome.error.unwrap_or("远端探测失败".into())),
            Err(error) => return Err(error),
        }
    }
    Err(format!(
        "无法使用 Shell 或 PowerShell 运行远端探针: {}",
        errors.join("; ")
    ))
}
