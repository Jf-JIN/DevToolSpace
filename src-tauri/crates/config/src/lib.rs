pub fn parse_workspace(text: &str) -> Result<dts_core::Workspace, String> {
    if text.len() > 8 * 1024 * 1024 {
        return Err("配置文件超过 8 MiB".into());
    }
    let workspace =
        serde_json::from_str(text).map_err(|e| format!("配置文件不是有效的工作区 JSON: {e}"))?;
    workflow::validate_workspace(&workspace)?;
    Ok(workspace)
}
