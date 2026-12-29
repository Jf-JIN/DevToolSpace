use dts_core::LogStream;
pub use runtime::session::*;
use std::{process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
    sync::mpsc,
};
use tokio_util::sync::CancellationToken;
struct ProcessTree {
    #[cfg(windows)]
    handle: usize,
    #[cfg(unix)]
    pid: i32,
}
impl ProcessTree {
    fn attach(child: &Child) -> Result<Self, String> {
        #[cfg(windows)]
        unsafe {
            use windows_sys::Win32::{Foundation::CloseHandle, System::JobObjects::*};
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(std::io::Error::last_os_error().to_string());
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as _,
                std::mem::size_of_val(&limits) as u32,
            ) == 0
                || AssignProcessToJobObject(
                    handle,
                    child.raw_handle().ok_or("进程句柄不可用")? as _,
                ) == 0
            {
                let e = std::io::Error::last_os_error().to_string();
                CloseHandle(handle);
                return Err(e);
            }
            Ok(Self {
                handle: handle as usize,
            })
        }
        #[cfg(unix)]
        {
            Ok(Self {
                pid: child.id().ok_or("进程已结束")? as i32,
            })
        }
    }
}
impl Drop for ProcessTree {
    fn drop(&mut self) {
        #[cfg(windows)]
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.handle as _);
        }
        #[cfg(unix)]
        unsafe {
            libc::kill(-self.pid, libc::SIGKILL);
        }
    }
}
pub fn command(spec: &ProcessSpec) -> Command {
    let mut c = Command::new(&spec.program);
    c.args(&spec.args)
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1")
        .envs(&spec.env)
        .stdin(if spec.interactive {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(cwd) = &spec.cwd {
        c.current_dir(cwd);
    }
    #[cfg(windows)]
    {
        c.creation_flags(0x08000000);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.as_std_mut().process_group(0);
    }
    c
}
async fn reader<R: AsyncRead + Unpin>(
    mut stream: R,
    kind: LogStream,
    emit: Emit,
    secrets: Secrets,
) {
    let mut bytes = [0u8; 8192];
    let mut decoder = encoding_rs::UTF_8.new_decoder();
    let mut filter = TextFilter::new(secrets);
    loop {
        let count = match stream.read(&mut bytes).await {
            Ok(n) => n,
            Err(e) => {
                emit(Output::Text(
                    LogStream::System,
                    format!("读取输出失败: {e}\n"),
                ));
                0
            }
        };
        let mut text = String::with_capacity(count * 3 + 16);
        let _ = decoder.decode_to_string(&bytes[..count], &mut text, count == 0);
        let text = filter.push(&text, count == 0);
        if !text.is_empty() {
            emit(Output::Text(kind.clone(), text));
        }
        if count == 0 {
            break;
        }
    }
}
pub async fn run_process(
    spec: ProcessSpec,
    mut input: mpsc::Receiver<Input>,
    cancel: CancellationToken,
    emit: Emit,
    secrets: Secrets,
) -> Result<Outcome, String> {
    if cancel.is_cancelled() {
        return Ok(Outcome {
            exit_code: None,
            error: Some("任务已取消".into()),
            cancelled: true,
        });
    }
    if spec.program.as_os_str().is_empty() {
        return Err("解释器路径为空".into());
    }
    let mut child = command(&spec)
        .spawn()
        .map_err(|e| format!("无法启动 {}: {e}", spec.program.display()))?;
    let tree = match ProcessTree::attach(&child) {
        Ok(t) => t,
        Err(e) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return Err(format!("无法管理子进程: {e}"));
        }
    };
    let stdout = tokio::spawn(reader(
        child.stdout.take().unwrap(),
        LogStream::Stdout,
        emit.clone(),
        secrets.clone(),
    ));
    let stderr = tokio::spawn(reader(
        child.stderr.take().unwrap(),
        LogStream::Stderr,
        emit.clone(),
        secrets.clone(),
    ));
    let mut stdin = child.stdin.take();
    let mut input_closed = !spec.interactive;
    if spec.interactive {
        emit(Output::Prompt {
            message: "标准输入已打开".into(),
            password: spec.password,
            waiting: true,
        });
    }
    let deadline = runtime::session::deadline(spec.timeout);
    tokio::pin!(deadline);
    let outcome = loop {
        tokio::select! {
            biased;
            _=cancel.cancelled()=>{break Outcome{exit_code:None,error:Some("用户取消了任务".into()),cancelled:true};}
            _=&mut deadline=>{break Outcome{exit_code:None,error:Some(format!("执行超过 {} 秒",spec.timeout.as_secs())),cancelled:false};}
            status=child.wait()=>{break match status{Ok(s)=>Outcome{exit_code:s.code(),error:if s.success(){None}else{Some(format!("进程退出码: {}",s.code().map(|n|n.to_string()).unwrap_or("signal".into())))},cancelled:false},Err(e)=>Outcome{exit_code:None,error:Some(e.to_string()),cancelled:false}};}
            message=input.recv(),if !input_closed=>{
                if let Some(message)=message{
                    let result=if let Some(line)=message.line{
                        if message.hidden||spec.password{let mut values=secrets.lock().unwrap_or_else(|e|e.into_inner());if !line.is_empty()&&!values.contains(&line){values.push(line.clone());}}
                        let mut data=line.as_bytes().to_vec();data.push(b'\n');
                        if let Some(writer)=stdin.as_mut(){match tokio::select! { biased; _ = cancel.cancelled() => Ok(Err(std::io::Error::new(std::io::ErrorKind::Interrupted,"任务已取消"))), result = tokio::time::timeout(Duration::from_secs(5),writer.write_all(&data)) => result }{Ok(Ok(()))=>{emit(Output::Text(LogStream::System,if message.hidden||spec.password{"已发送输入(内容已隐藏)\n".into()}else{format!("已发送输入: {line}\n")}));Ok(())},Ok(Err(e))=>Err(e.to_string()),Err(_)=>Err("标准输入写入超时".into())}}
                        else{Err("标准输入已关闭".into())}
                    }else{stdin.take();input_closed=true;emit(Output::Prompt{message:"标准输入已关闭".into(),password:spec.password,waiting:false});Ok(())};
                    let _=message.reply.send(result);
                }else{stdin.take();input_closed=true;}
            }
        }
    };
    stdin.take();
    drop(tree);
    if child.id().is_some() {
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    let _ = tokio::time::timeout(Duration::from_secs(3), async {
        let _ = stdout.await;
        let _ = stderr.await;
    })
    .await;
    if spec.interactive {
        emit(Output::Prompt {
            message: "任务已结束".into(),
            password: spec.password,
            waiting: false,
        });
    }
    Ok(outcome)
}
pub async fn capture(
    spec: ProcessSpec,
    cancel: CancellationToken,
) -> Result<(Outcome, String, String), String> {
    let captured = std::sync::Arc::new(std::sync::Mutex::new((String::new(), String::new())));
    let result = captured.clone();
    let abort = cancel.clone();
    let emit: Emit = std::sync::Arc::new(move |event| {
        if let Output::Text(stream, text) = event {
            let mut result = result.lock().unwrap_or_else(|e| e.into_inner());
            if result.0.len() + result.1.len() + text.len() > 262144 {
                abort.cancel();
                return;
            }
            match stream {
                LogStream::Stdout => result.0.push_str(&text),
                LogStream::Stderr => result.1.push_str(&text),
                _ => {}
            }
        }
    });
    let (_sender, input) = mpsc::channel(1);
    let outcome = run_process(
        spec,
        input,
        cancel,
        emit,
        std::sync::Arc::new(std::sync::Mutex::new(Vec::new())),
    )
    .await?;
    let result = captured.lock().unwrap_or_else(|e| e.into_inner());
    Ok((outcome, result.0.clone(), result.1.clone()))
}
