use crate::{Config, Pool};
use dts_core::{LogStream, TransferConfig, id};
use runtime::session::{Emit, Outcome, Output};
use russh_sftp::{client::SftpSession, protocol::FileAttributes};
use std::{
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    fs,
    io::{AsyncReadExt, AsyncWriteExt},
};
use tokio_util::sync::CancellationToken;
fn remote_path(path: &str) -> Result<String, String> {
    if !path.starts_with('/') || path.contains('\0') {
        return Err("远端路径应为绝对路径".into());
    }
    let mut parts = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                if parts.pop().is_none() {
                    return Err("远端路径超出根目录".into());
                }
            }
            _ => parts.push(part),
        }
    }
    Ok(format!("/{}", parts.join("/")))
}
pub fn safe_name(name: &str) -> bool {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
        return false;
    }
    if cfg!(windows) {
        let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
        if name.ends_with(['.', ' '])
            || name
                .chars()
                .any(|c| c.is_control() || "<>:\"|?*".contains(c))
            || ["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && matches!(stem.as_bytes()[3], b'1'..=b'9'))
        {
            return false;
        }
    }
    true
}
async fn mkdirs(sftp: &SftpSession, path: &str) -> Result<(), String> {
    let path = remote_path(path)?;
    let mut current = String::new();
    for part in path.split('/').filter(|p| !p.is_empty()) {
        current.push('/');
        current.push_str(part);
        match sftp.symlink_metadata(current.clone()).await {
            Ok(m) if m.is_dir() && !m.is_symlink() => {}
            Ok(_) => return Err(format!("目标路径不是普通目录: {current}")),
            Err(_) => sftp
                .create_dir(current.clone())
                .await
                .map_err(|e| format!("创建远端目录 {current}: {e}"))?,
        }
    }
    Ok(())
}
async fn local_parent(path: &Path) -> Result<(), String> {
    let mut ancestors: Vec<_> = path.ancestors().collect();
    ancestors.reverse();
    for item in ancestors {
        if item.as_os_str().is_empty() {
            continue;
        }
        if let Ok(meta) = fs::symlink_metadata(item).await {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err(format!("下载目标包含重解析点: {}", item.display()));
                }
            }
            if meta.file_type().is_symlink() {
                return Err(format!("下载目标包含符号链接: {}", item.display()));
            }
        }
    }
    fs::create_dir_all(path).await.map_err(|e| e.to_string())
}
struct Item {
    local: PathBuf,
    remote: String,
    size: u64,
    mode: Option<u32>,
}
async fn upload_items(
    sftp: &SftpSession,
    local: &Path,
    remote: &str,
    cancel: &CancellationToken,
) -> Result<Vec<Item>, String> {
    let meta = fs::symlink_metadata(local)
        .await
        .map_err(|e| format!("无法读取上传源 {}: {e}", local.display()))?;
    if meta.file_type().is_symlink() {
        return Err("上传不跟随符号链接".into());
    }
    let mut pending = vec![(local.to_path_buf(), remote.to_string())];
    if meta.is_file()
        && sftp
            .symlink_metadata(remote)
            .await
            .is_ok_and(|m| m.is_dir())
    {
        pending[0].1 = format!(
            "{}/{}",
            remote.trim_end_matches('/'),
            local.file_name().ok_or("文件名无效")?.to_string_lossy()
        );
    }
    let mut files = Vec::new();
    let mut count = 0;
    while let Some((source, target)) = pending.pop() {
        if cancel.is_cancelled() {
            return Err("传输已取消或超时".into());
        }
        count += 1;
        if count > 100000 {
            return Err("单次上传超过 100000 个文件或目录".into());
        }
        let meta = fs::symlink_metadata(&source)
            .await
            .map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(format!("上传源包含重解析点: {}", source.display()));
            }
        }
        if meta.file_type().is_symlink() {
            return Err(format!("上传源包含符号链接: {}", source.display()));
        }
        if meta.is_dir() {
            mkdirs(sftp, &target).await?;
            let mut children = fs::read_dir(&source).await.map_err(|e| e.to_string())?;
            while let Some(entry) = children.next_entry().await.map_err(|e| e.to_string())? {
                if cancel.is_cancelled() {
                    return Err("传输已取消或超时".into());
                }
                let name = entry.file_name().to_string_lossy().to_string();
                pending.push((
                    entry.path(),
                    format!("{}/{name}", target.trim_end_matches('/')),
                ));
            }
        } else if meta.is_file() {
            #[cfg(not(unix))]
            let mode = None;
            #[cfg(unix)]
            let mode = {
                use std::os::unix::fs::PermissionsExt;
                Some(meta.permissions().mode() & 0o777)
            };
            files.push(Item {
                local: source,
                remote: target,
                size: meta.len(),
                mode,
            });
        } else {
            return Err("上传仅支持普通文件和目录".into());
        }
    }
    Ok(files)
}
async fn download_items(
    sftp: &SftpSession,
    remote: &str,
    local: &Path,
    cancel: &CancellationToken,
) -> Result<Vec<Item>, String> {
    let meta = sftp
        .symlink_metadata(remote)
        .await
        .map_err(|e| e.to_string())?;
    let mut target = local.to_path_buf();
    if meta.is_regular() && fs::metadata(local).await.is_ok_and(|m| m.is_dir()) {
        let name = remote.rsplit('/').next().unwrap_or("");
        if !safe_name(name) {
            return Err("远端文件名无法安全用于本机".into());
        }
        target.push(name);
    }
    let mut pending = vec![(remote.to_string(), target)];
    let mut files = Vec::new();
    let mut count = 0;
    while let Some((source, target)) = pending.pop() {
        if cancel.is_cancelled() {
            return Err("传输已取消或超时".into());
        }
        count += 1;
        if count > 100000 {
            return Err("单次下载超过 100000 个文件或目录".into());
        }
        let meta = sftp
            .symlink_metadata(source.clone())
            .await
            .map_err(|e| e.to_string())?;
        if meta.is_symlink() {
            return Err(format!("下载不跟随符号链接: {source}"));
        }
        if meta.is_dir() {
            local_parent(&target).await?;
            for entry in sftp
                .read_dir(source.clone())
                .await
                .map_err(|e| e.to_string())?
            {
                let name = entry.file_name();
                if name == "." || name == ".." {
                    continue;
                }
                if !safe_name(&name) {
                    return Err(format!("远端返回不安全或本机不支持的文件名: {name}"));
                }
                pending.push((
                    format!("{}/{name}", source.trim_end_matches('/')),
                    target.join(name),
                ));
            }
        } else if meta.is_regular() {
            files.push(Item {
                local: target,
                remote: source,
                size: meta.size.unwrap_or(0),
                mode: meta.permissions.map(|p| p & 0o777),
            });
        } else {
            return Err("下载仅支持普通文件和目录".into());
        }
    }
    Ok(files)
}
async fn upload(
    sftp: &SftpSession,
    item: &Item,
    cancel: &CancellationToken,
    emit: &Emit,
    done: &mut u64,
    total: u64,
) -> Result<(), String> {
    let parent = item
        .remote
        .rsplit_once('/')
        .map(|(p, _)| if p.is_empty() { "/" } else { p })
        .ok_or("远端目标无效")?;
    mkdirs(sftp, parent).await?;
    if sftp
        .symlink_metadata(item.remote.clone())
        .await
        .is_ok_and(|m| !m.is_regular())
    {
        return Err("上传目标不是普通文件".into());
    }
    let temporary = format!("{}.{}.part", item.remote, id());
    let mut backup = None;
    let result=async{
        let mut source=fs::File::open(&item.local).await.map_err(|e|e.to_string())?;let mut dest=sftp.create(temporary.clone()).await.map_err(|e|e.to_string())?;let mut buffer=vec![0u8;32768];
        loop{let count=tokio::select!{_ = cancel.cancelled()=>return Err("传输已取消".into()),r=source.read(&mut buffer)=>r.map_err(|e|e.to_string())?};if count==0{break;}tokio::select!{_ = cancel.cancelled()=>return Err("传输已取消".into()),r=dest.write_all(&buffer[..count])=>r.map_err(|e|e.to_string())?};*done+=count as u64;emit(Output::Progress(if total==0{0.0}else{(*done as f64/total as f64*100.0).min(99.0)}));}
        dest.shutdown().await.map_err(|e|e.to_string())?;if cancel.is_cancelled(){return Err("传输已取消".into());}
        if let Some(mode)=item.mode{sftp.set_metadata(temporary.clone(),FileAttributes{permissions:Some(mode),..Default::default()}).await.map_err(|e|e.to_string())?;}
        if sftp.symlink_metadata(item.remote.clone()).await.is_ok(){let old=format!("{}.{}.backup",item.remote,id());sftp.rename(item.remote.clone(),old.clone()).await.map_err(|e|e.to_string())?;backup=Some(old);}
        sftp.rename(temporary.clone(),item.remote.clone()).await.map_err(|e|e.to_string())?;Ok(())
    }.await;
    if result.is_err() {
        let _ = sftp.remove_file(temporary).await;
        if let Some(old) = backup {
            if let Err(error) = sftp.rename(old.clone(), item.remote.clone()).await {
                return Err(format!(
                    "上传提交失败且恢复失败: {error}; 原文件保留为 {old}"
                ));
            }
        }
    } else if let Some(old) = backup {
        let _ = sftp.remove_file(old).await;
    }
    result
}
async fn download(
    sftp: &SftpSession,
    item: &Item,
    cancel: &CancellationToken,
    emit: &Emit,
    done: &mut u64,
    total: u64,
) -> Result<(), String> {
    let parent = item.local.parent().ok_or("本地目标无效")?;
    local_parent(parent).await?;
    if fs::symlink_metadata(&item.local)
        .await
        .is_ok_and(|m| m.file_type().is_symlink() || !m.is_file())
    {
        return Err("下载目标不是普通文件".into());
    }
    let temporary = parent.join(format!(".DevToolSpace-{}.part", id()));
    let result=async{
        let mut source=sftp.open(item.remote.clone()).await.map_err(|e|e.to_string())?;let mut dest=fs::OpenOptions::new().create_new(true).write(true).open(&temporary).await.map_err(|e|e.to_string())?;let mut buffer=vec![0u8;32768];
        loop{let count=tokio::select!{_ = cancel.cancelled()=>return Err("传输已取消".into()),r=source.read(&mut buffer)=>r.map_err(|e|e.to_string())?};if count==0{break;}dest.write_all(&buffer[..count]).await.map_err(|e|e.to_string())?;*done+=count as u64;emit(Output::Progress(if total==0{0.0}else{(*done as f64/total as f64*100.0).min(99.0)}));}
        dest.sync_all().await.map_err(|e|e.to_string())?;drop(dest);if cancel.is_cancelled(){return Err("传输已取消".into());}
        #[cfg(unix)]if let Some(mode)=item.mode{use std::os::unix::fs::PermissionsExt;fs::set_permissions(&temporary,std::fs::Permissions::from_mode(mode)).await.map_err(|e|e.to_string())?;}
        fs::rename(&temporary,&item.local).await.map_err(|e|e.to_string())?;Ok(())
    }.await;
    if result.is_err() {
        let _ = fs::remove_file(temporary).await;
    }
    result
}
pub async fn execute(
    pool: &Pool,
    config: Config,
    body: &TransferConfig,
    uploading: bool,
    timeout: u32,
    cancel: CancellationToken,
    emit: Emit,
) -> Result<Outcome, String> {
    let remote = remote_path(&body.remote_path)?;
    let local = PathBuf::from(&body.local_path);
    let _transfer = tokio::select! { _ = cancel.cancelled() => return Ok(Outcome {exit_code:None, error:Some("传输已取消".into()), cancelled:true}), lock = pool.transfer_guard(&config) => lock };
    let (channel, _permit) = tokio::select! {_ = cancel.cancelled()=>return Ok(Outcome{exit_code:None,error:Some("传输已取消".into()),cancelled:true}),r=pool.channel(config)=>r?};
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|e| e.to_string())?;
    let sftp = tokio::time::timeout(
        Duration::from_secs(if timeout == 0 { 15 } else { timeout.min(15) }.into()),
        SftpSession::new(channel.into_stream()),
    )
    .await
    .map_err(|_| "SFTP 握手超时")?
    .map_err(|e| e.to_string())?;
    sftp.set_timeout(10);
    let token = cancel.child_token();
    let timeout_token = token.clone();
    let timer = tokio::spawn(async move {
        runtime::session::deadline(Duration::from_secs(timeout.into())).await;
        timeout_token.cancel();
    });
    let result = async {
        let files = if uploading {
            upload_items(&sftp, &local, &remote, &token).await?
        } else {
            download_items(&sftp, &remote, &local, &token).await?
        };
        let total = files
            .iter()
            .try_fold(0u64, |sum, f| sum.checked_add(f.size))
            .ok_or("文件总大小超过上限")?;
        let mut done = 0;
        for item in &files {
            if token.is_cancelled() {
                return Err("传输已取消或超时".into());
            }
            emit(Output::Text(
                LogStream::System,
                format!(
                    "{} {} {} {}\n",
                    if uploading { "上传" } else { "下载" },
                    item.local.display(),
                    if uploading { "→" } else { "←" },
                    item.remote
                ),
            ));
            if uploading {
                upload(&sftp, item, &token, &emit, &mut done, total).await?;
            } else {
                download(&sftp, item, &token, &emit, &mut done, total).await?;
            }
        }
        Ok(())
    }
    .await;
    timer.abort();
    let _ = tokio::time::timeout(Duration::from_secs(2), sftp.close()).await;
    if result.is_ok() {
        emit(Output::Progress(100.0));
    }
    Ok(Outcome {
        exit_code: if result.is_ok() { Some(0) } else { None },
        error: result.err(),
        cancelled: cancel.is_cancelled(),
    })
}
