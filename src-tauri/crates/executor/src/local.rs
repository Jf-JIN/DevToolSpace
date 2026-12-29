use crate::ProcessSpec;
use dts_core::*;
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
pub struct Prepared {
    pub spec: ProcessSpec,
    _temporary: Option<Temporary>,
}
struct Temporary(PathBuf);
impl Drop for Temporary {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn temporary(contents: &str, extension: &str, bom: bool) -> Result<(Temporary, PathBuf), String> {
    let dir = std::env::temp_dir().join(format!("DevToolSpace-{}", id()));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).map_err(|e| e.to_string())?;
    }
    let file = dir.join(format!("step.{extension}"));
    let mut bytes = if bom {
        vec![0xef, 0xbb, 0xbf]
    } else {
        Vec::new()
    };
    bytes.extend(contents.as_bytes());
    fs::write(&file, bytes).map_err(|e| e.to_string())?;
    Ok((Temporary(dir), file))
}
pub fn executable(kind: &CommandKind) -> Result<PathBuf, String> {
    Ok(match kind {
        CommandKind::Cmd => {
            #[cfg(windows)]
            {
                std::env::var_os("COMSPEC")
                    .map(PathBuf::from)
                    .unwrap_or_else(|| PathBuf::from("cmd.exe"))
            }
            #[cfg(not(windows))]
            {
                return Err("Cmd 仅支持 Windows".into());
            }
        }
        CommandKind::WindowsPowerShell => {
            #[cfg(windows)]
            {
                PathBuf::from(std::env::var_os("SystemRoot").unwrap_or("C:\\Windows".into()))
                    .join("System32/WindowsPowerShell/v1.0/powershell.exe")
            }
            #[cfg(not(windows))]
            {
                return Err("Windows PowerShell 仅支持 Windows".into());
            }
        }
        CommandKind::PowerShell7 => PathBuf::from(if cfg!(windows) { "pwsh.exe" } else { "pwsh" }),
        CommandKind::Bash => PathBuf::from(if cfg!(windows) {
            "bash.exe"
        } else {
            "/bin/bash"
        }),
        CommandKind::Sh => PathBuf::from(if cfg!(windows) { "sh.exe" } else { "/bin/sh" }),
        CommandKind::Custom => return Err("请配置自定义解释器".into()),
    })
}
pub fn prepare(config: &LocalCommandConfig, timeout: u32) -> Result<Prepared, String> {
    let cwd = config
        .cwd
        .as_ref()
        .filter(|p| !p.is_empty())
        .map(|p| std::fs::canonicalize(p).map_err(|e| format!("工作目录不可访问: {e}")))
        .transpose()?;
    let mut program = config
        .interpreter
        .as_ref()
        .map(|c| PathBuf::from(&c.executable))
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(executable(&config.kind).unwrap_or_default());
    if program.is_relative() && program.components().count() > 1 {
        program = cwd
            .clone()
            .unwrap_or(std::env::current_dir().map_err(|e| e.to_string())?)
            .join(program);
    }
    let mut args = Vec::new();
    let mut temp = None;
    if let Some(CommandSource::Script { path, arguments }) = &config.source {
        let path = Path::new(path);
        let path = if path.is_relative() {
            cwd.as_ref()
                .map(|cwd| cwd.join(path))
                .unwrap_or_else(|| path.into())
        } else {
            path.into()
        };
        if !path.is_file() {
            return Err(format!("脚本文件不存在: {}", path.display()));
        }
        if let Some(interpreter) = &config.interpreter {
            if config.kind == CommandKind::Cmd && interpreter.source == "probe" {
                program = path.clone();
            } else {
                let configured = utils::split_arguments(&interpreter.script_args)?;
                if cfg!(windows)
                    && interpreter.source == "probe"
                    && interpreter.syntax == "powershell"
                    && !configured
                        .iter()
                        .any(|a| a.eq_ignore_ascii_case("-ExecutionPolicy"))
                {
                    args.extend(["-ExecutionPolicy".into(), "Bypass".into()]);
                }
                args.extend(configured);
                args.push(path.to_string_lossy().into());
            }
        } else {
            match config.kind {
                CommandKind::Cmd => {
                    program = path.clone();
                }
                CommandKind::WindowsPowerShell | CommandKind::PowerShell7 => {
                    args.extend(
                        [
                            "-NoLogo",
                            "-NoProfile",
                            "-ExecutionPolicy",
                            "Bypass",
                            "-File",
                        ]
                        .map(str::to_string),
                    );
                    args.push(path.to_string_lossy().into());
                }
                _ => args.push(path.to_string_lossy().into()),
            }
        }
        args.extend(utils::split_arguments(arguments)?);
    } else if let Some(interpreter) = config
        .interpreter
        .as_ref()
        .filter(|i| config.kind == CommandKind::Custom || i.source == "custom")
    {
        args.extend(utils::split_arguments(&interpreter.command_args)?);
        args.push(config.command.clone());
    } else {
        let (extension, contents, bom) = match config.kind {
            CommandKind::Cmd => (
                "cmd",
                format!(
                    "@echo off\r\nchcp 65001 >nul\r\n{}\r\n",
                    config.command.replace("\r\n", "\n").replace('\n', "\r\n")
                ),
                false,
            ),
            CommandKind::WindowsPowerShell | CommandKind::PowerShell7 => (
                "ps1",
                format!(
                    "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n$ErrorActionPreference = 'Stop'\n{}\nif ($null -ne $LASTEXITCODE) {{ exit $LASTEXITCODE }}\n",
                    config.command
                ),
                true,
            ),
            CommandKind::Bash | CommandKind::Sh => ("sh", config.command.clone(), false),
            CommandKind::Custom => return Err("请配置自定义解释器".into()),
        };
        let (owned, path) = temporary(&contents, extension, bom)?;
        temp = Some(owned);
        match config.kind {
            CommandKind::Cmd => program = path,
            CommandKind::WindowsPowerShell | CommandKind::PowerShell7 => {
                args.extend(
                    [
                        "-NoLogo",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                    ]
                    .map(str::to_string),
                );
                args.push(path.to_string_lossy().into());
            }
            _ => args.push(path.to_string_lossy().into()),
        }
    }
    if program.as_os_str().is_empty() {
        return Err("解释器路径为空或当前平台不支持该解释器".into());
    }
    Ok(Prepared {
        spec: ProcessSpec {
            program,
            args,
            cwd,
            env: config.execution_env.clone(),
            interactive: config.interactive,
            password: config.input_prompt.as_deref() == Some("password"),
            timeout: Duration::from_secs(timeout.into()),
        },
        _temporary: temp,
    })
}
