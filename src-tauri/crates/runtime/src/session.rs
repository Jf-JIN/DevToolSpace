use dts_core::{LogStream, TextMap};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::oneshot;
#[derive(Clone, Debug)]
pub enum Output {
    Text(LogStream, String),
    Progress(f64),
    Prompt {
        message: String,
        password: bool,
        waiting: bool,
    },
}
pub type Emit = Arc<dyn Fn(Output) + Send + Sync>;
pub type Secrets = Arc<Mutex<Vec<String>>>;
/// A zero duration means no overall execution deadline. Cancellation stays active.
pub async fn deadline(duration: Duration) {
    if duration.is_zero() {
        std::future::pending::<()>().await;
    } else {
        tokio::time::sleep(duration).await;
    }
}
pub struct Input {
    pub line: Option<String>,
    pub hidden: bool,
    pub reply: oneshot::Sender<Result<(), String>>,
}
#[derive(Clone, Debug)]
pub struct ProcessSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    pub env: TextMap,
    pub interactive: bool,
    pub password: bool,
    pub timeout: Duration,
}
#[derive(Clone, Debug)]
pub struct Outcome {
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub cancelled: bool,
}
impl Outcome {
    pub fn success(&self) -> bool {
        !self.cancelled && self.error.is_none() && self.exit_code == Some(0)
    }
}
/// Preserve UTF-8 fragments and withhold a suffix so secrets spanning reads stay hidden.
pub struct TextFilter {
    pending: String,
    secrets: Secrets,
}
impl TextFilter {
    pub fn new(secrets: Secrets) -> Self {
        Self {
            pending: String::new(),
            secrets,
        }
    }
    pub fn push(&mut self, text: &str, end: bool) -> String {
        self.pending.push_str(text);
        let secrets = self.secrets.lock().unwrap_or_else(|e| e.into_inner());
        let tail = secrets
            .iter()
            .map(|s| s.len().saturating_sub(1))
            .max()
            .unwrap_or(0);
        let mut safe = if end {
            self.pending.len()
        } else {
            self.pending.len().saturating_sub(tail)
        };
        while !self.pending.is_char_boundary(safe) {
            safe -= 1;
        }
        let mut output = String::new();
        let mut index = 0;
        while index < safe {
            if let Some(secret) = secrets
                .iter()
                .filter(|s| !s.is_empty() && self.pending[index..].starts_with(s.as_str()))
                .max_by_key(|s| s.len())
            {
                output.push_str("[已隐藏]");
                index += secret.len();
            } else {
                let ch = self.pending[index..].chars().next().unwrap();
                output.push(ch);
                index += ch.len_utf8();
            }
        }
        self.pending.drain(..index);
        output
    }
}
