use crate::{Config, Pool};
use base64::Engine;
use dts_core::{CommandKind, CommandSource, LogStream, RemoteCommandConfig};
use runtime::session::*;
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use utils::quote_sh;
fn ps(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}
pub fn powershell_command(executable: &str, script: &str) -> Result<String, String> {
    if executable.contains('"') {
        return Err("远端解释器路径不能包含双引号".into());
    }
    let bytes: Vec<_> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    let executable = if executable.contains(' ') {
        format!("\"{executable}\"")
    } else {
        executable.into()
    };
    Ok(format!(
        "{executable} -NoLogo -NoProfile -EncodedCommand {encoded}"
    ))
}
pub fn command_line(config: &RemoteCommandConfig) -> Result<String, String> {
    if let Some(interpreter) = config.interpreter.as_ref().filter(|i| {
        config.kind == CommandKind::Custom
            && i.syntax != "powershell"
            && (i.executable.to_ascii_lowercase().ends_with(".exe")
                || i.executable.as_bytes().get(1) == Some(&b':'))
    }) {
        let mut script = String::from(
            "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n$ErrorActionPreference = 'Stop'\n",
        );
        for (k, v) in &config.execution_env {
            script.push_str(&format!(
                "[Environment]::SetEnvironmentVariable({}, {}, 'Process')\n",
                ps(k),
                ps(v)
            ));
        }
        if let Some(cwd) = &config.cwd {
            script.push_str(&format!("Set-Location -LiteralPath {}\n", ps(cwd)));
        }
        let mut args = if let Some(CommandSource::Script { path, arguments }) = &config.source {
            let mut values = utils::split_arguments(&interpreter.script_args)?;
            values.push(path.clone());
            values.extend(utils::split_arguments(arguments)?);
            values
        } else {
            let mut values = utils::split_arguments(&interpreter.command_args)?;
            values.push(config.command.clone());
            values
        };
        script.push_str(&format!(
            "& {} {}\nexit $LASTEXITCODE\n",
            ps(&interpreter.executable),
            args.drain(..).map(|s| ps(&s)).collect::<Vec<_>>().join(" ")
        ));
        return powershell_command("powershell.exe", &script);
    }
    if config.kind == CommandKind::Cmd {
        let mut script = String::from(
            "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n$ErrorActionPreference = 'Stop'\n",
        );
        for (k, v) in &config.execution_env {
            script.push_str(&format!(
                "[Environment]::SetEnvironmentVariable({}, {}, 'Process')\n",
                ps(k),
                ps(v)
            ));
        }
        if let Some(cwd) = &config.cwd {
            script.push_str(&format!("Set-Location -LiteralPath {}\n", ps(cwd)));
        }
        if let Some(CommandSource::Script { path, arguments }) = &config.source {
            script.push_str(&format!(
                "& {} {}\nexit $LASTEXITCODE\n",
                ps(path),
                utils::split_arguments(arguments)?
                    .iter()
                    .map(|s| ps(s))
                    .collect::<Vec<_>>()
                    .join(" ")
            ));
        } else {
            let content = format!(
                "@echo off\r\nchcp 65001 >nul\r\n{}\r\n",
                config.command.replace("\r\n", "\n").replace('\n', "\r\n")
            );
            script.push_str(&format!("$f = [IO.Path]::Combine([IO.Path]::GetTempPath(), '{}.cmd')\n[IO.File]::WriteAllText($f, {}, [Text.UTF8Encoding]::new($false))\ntry {{ & $f; $code = $LASTEXITCODE }} finally {{ Remove-Item -LiteralPath $f -ErrorAction SilentlyContinue }}\nexit $code\n",dts_core::id(),ps(&content)));
        }
        return powershell_command("powershell.exe", &script);
    }
    let powershell = matches!(
        config.kind,
        CommandKind::WindowsPowerShell | CommandKind::PowerShell7
    ) || config
        .interpreter
        .as_ref()
        .is_some_and(|i| i.syntax == "powershell");
    if powershell {
        let mut script = String::from(
            "$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n$ErrorActionPreference = 'Stop'\n",
        );
        for (k, v) in &config.execution_env {
            script.push_str(&format!(
                "[Environment]::SetEnvironmentVariable({}, {}, 'Process')\n",
                ps(k),
                ps(v)
            ));
        }
        if let Some(cwd) = &config.cwd {
            script.push_str(&format!("Set-Location -LiteralPath {}\n", ps(cwd)));
        }
        if let Some(CommandSource::Script { path, arguments }) = &config.source {
            script.push_str(&format!(
                "& {} {}\n",
                ps(path),
                utils::split_arguments(arguments)?
                    .iter()
                    .map(|s| ps(s))
                    .collect::<Vec<_>>()
                    .join(" ")
            ));
        } else {
            script.push_str(&config.command);
        }
        script.push_str("\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }\n");
        let executable = config
            .interpreter
            .as_ref()
            .map(|i| i.executable.as_str())
            .unwrap_or(if config.kind == CommandKind::PowerShell7 {
                "pwsh"
            } else {
                "powershell"
            });
        return powershell_command(executable, &script);
    }
    let mut script = String::new();
    for (k, v) in &config.execution_env {
        script.push_str(&format!("export {k}={}\n", quote_sh(v)));
    }
    if let Some(cwd) = &config.cwd {
        script.push_str(&format!("cd {} || exit $?\n", quote_sh(cwd)));
    }
    let executable = config
        .interpreter
        .as_ref()
        .map(|i| i.executable.as_str())
        .unwrap_or(if config.kind == CommandKind::Bash {
            "bash"
        } else {
            "sh"
        });
    let mut args = if let Some(CommandSource::Script { path, arguments }) = &config.source {
        let mut args = config
            .interpreter
            .as_ref()
            .map(|i| utils::split_arguments(&i.script_args))
            .transpose()?
            .unwrap_or_default();
        args.push(path.clone());
        args.extend(utils::split_arguments(arguments)?);
        args
    } else {
        let mut args = config
            .interpreter
            .as_ref()
            .map(|i| utils::split_arguments(&i.command_args))
            .transpose()?
            .unwrap_or_else(|| vec!["-c".into()]);
        args.push(config.command.clone());
        args
    };
    let invocation = std::iter::once(executable.to_string())
        .chain(args.drain(..))
        .map(|s| quote_sh(&s))
        .collect::<Vec<_>>()
        .join(" ");
    script.push_str(&format!("exec {invocation}"));
    Ok(format!("sh -c {}", quote_sh(&script)))
}
pub async fn execute(
    pool: &Pool,
    config: Config,
    command: String,
    interactive: bool,
    password: bool,
    timeout: u32,
    mut input: mpsc::Receiver<Input>,
    cancel: CancellationToken,
    emit: Emit,
    secrets: Secrets,
) -> Result<Outcome, String> {
    let (mut channel, _permit) = tokio::select! {_ = cancel.cancelled()=>return Ok(Outcome{exit_code:None,error:Some("用户取消了任务".into()),cancelled:true}),result=pool.channel(config)=>result?};
    if interactive {
        channel
            .request_pty(
                true,
                "xterm-256color",
                120,
                40,
                0,
                0,
                &[(russh::Pty::ECHO, 0)],
            )
            .await
            .map_err(|e| e.to_string())?;
    }
    channel
        .exec(true, command)
        .await
        .map_err(|e| e.to_string())?;
    if !interactive {
        channel.eof().await.map_err(|e| e.to_string())?;
    }
    let deadline = runtime::session::deadline(Duration::from_secs(timeout.into()));
    tokio::pin!(deadline);
    let mut exit = None;
    let mut error = None;
    let mut cancelled = false;
    let mut closed = !interactive;
    let mut out_filter = TextFilter::new(secrets.clone());
    let mut err_filter = TextFilter::new(secrets.clone());
    let mut out_decoder = encoding_rs::UTF_8.new_decoder();
    let mut err_decoder = encoding_rs::UTF_8.new_decoder();
    if interactive {
        emit(Output::Prompt {
            message: "远端标准输入已打开".into(),
            password,
            waiting: true,
        });
    }
    loop {
        tokio::select! {
            _=cancel.cancelled()=>{cancelled=true;error=Some("用户取消了任务".into());let _=tokio::time::timeout(Duration::from_secs(1),channel.signal(russh::Sig::KILL)).await;break;}
            _=&mut deadline=>{error=Some(format!("远端执行超过 {timeout} 秒"));let _=tokio::time::timeout(Duration::from_secs(1),channel.signal(russh::Sig::KILL)).await;break;}
            message=channel.wait()=>{match message{
                Some(russh::ChannelMsg::Data{data})|Some(russh::ChannelMsg::ExtendedData{data,ext:0})=>{let mut text=String::with_capacity(data.len()*3+16);let _=out_decoder.decode_to_string(&data,&mut text,false);let text=out_filter.push(&text,false);if !text.is_empty(){emit(Output::Text(LogStream::Stdout,text));}},
                Some(russh::ChannelMsg::ExtendedData{data,..})=>{let mut text=String::with_capacity(data.len()*3+16);let _=err_decoder.decode_to_string(&data,&mut text,false);let text=err_filter.push(&text,false);if !text.is_empty(){emit(Output::Text(LogStream::Stderr,text));}},
                Some(russh::ChannelMsg::ExitStatus{exit_status})=>{exit=Some(exit_status as i32);},
                Some(russh::ChannelMsg::ExitSignal{..})=>{error=Some("远端进程被信号终止".into());},
                Some(russh::ChannelMsg::Close)|None=>break,_=>{}
            }}
            message=input.recv(),if !closed=>{if let Some(message)=message{let result=if let Some(line)=message.line{
                if password||message.hidden{let mut values=secrets.lock().unwrap_or_else(|e|e.into_inner());if !line.is_empty(){values.push(line.clone());}}
                let mut bytes=line.as_bytes().to_vec();bytes.push(b'\r');let result=channel.data(bytes.as_slice()).await.map_err(|e|e.to_string());
                if result.is_ok(){emit(Output::Text(LogStream::System,if password||message.hidden{"已发送输入(内容已隐藏)\n".into()}else{format!("已发送输入: {line}\n")}));}result
            }else{closed=true;let _=channel.data(&b"\x04"[..]).await;channel.eof().await.map_err(|e|e.to_string())};let _=message.reply.send(result);}else{closed=true;let _=channel.eof().await;}}
        }
    }
    let _ = tokio::time::timeout(Duration::from_secs(1), channel.close()).await;
    for (decoder, filter, stream) in [
        (&mut out_decoder, &mut out_filter, LogStream::Stdout),
        (&mut err_decoder, &mut err_filter, LogStream::Stderr),
    ] {
        let mut text = String::with_capacity(16);
        let _ = decoder.decode_to_string(&[], &mut text, true);
        let text = filter.push(&text, true);
        if !text.is_empty() {
            emit(Output::Text(stream, text));
        }
    }
    if interactive {
        emit(Output::Prompt {
            message: "远端任务已结束".into(),
            password,
            waiting: false,
        });
    }
    if error.is_none() && exit != Some(0) {
        error = Some(
            exit.map(|c| format!("远端退出码: {c}"))
                .unwrap_or("服务器未返回退出状态".into()),
        );
    }
    Ok(Outcome {
        exit_code: exit,
        error,
        cancelled,
    })
}
