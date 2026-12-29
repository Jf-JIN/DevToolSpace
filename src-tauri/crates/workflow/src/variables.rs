use dts_core::*;
pub fn resolve(text: &str, values: &TextMap) -> Result<String, String> {
    expand(text, values, &mut Vec::new())
}
fn expand(text: &str, values: &TextMap, stack: &mut Vec<String>) -> Result<String, String> {
    if stack.len() > 16 {
        return Err("变量嵌套超过 16 层".into());
    }
    let mut result = String::new();
    let mut remaining = text;
    while !remaining.is_empty() {
        if remaining.starts_with("$${") || remaining.starts_with("${") {
            let escaped = remaining.starts_with("$${");
            let start = if escaped { 3 } else { 2 };
            let end = remaining[start..].find('}').ok_or("变量缺少结束大括号")? + start;
            let key = &remaining[start..end];
            if escaped {
                result.push_str(&format!(
                    "{}{{{key}}}",
                    if key.starts_with("steps.") { "$$" } else { "$" }
                ));
            } else {
                if stack.iter().any(|k| k == key) {
                    return Err(format!("变量循环引用: {} → {key}", stack.join(" → ")));
                }
                if key.starts_with("steps.") {
                    result.push_str(&format!("${{{key}}}"));
                    remaining = &remaining[end + 1..];
                    continue;
                }
                let value = values
                    .get(key)
                    .ok_or_else(|| format!("未定义变量: {key}; Shell 变量请使用 $${{…}} 转义"))?;
                stack.push(key.into());
                result.push_str(&expand(value, values, stack)?);
                stack.pop();
            }
            remaining = &remaining[end + 1..];
        } else {
            let ch = remaining.chars().next().unwrap();
            result.push(ch);
            remaining = &remaining[ch.len_utf8()..];
        }
        if result.len() > 1_000_000 {
            return Err("变量展开后内容超过 1 MiB".into());
        }
    }
    Ok(result)
}
pub fn environment(
    project: &WorkProject,
    local: bool,
    selected: Option<&Vec<String>>,
) -> Result<TextMap, String> {
    let mut result = TextMap::new();
    if let Some(ids) = selected {
        if ids
            .iter()
            .any(|id| !project.environment_sets.iter().any(|s| &s.id == id))
        {
            return Err("选择的环境变量组已不存在".into());
        }
    }
    for group in &project.environment_sets {
        if !selected
            .map(|s| s.contains(&group.id))
            .unwrap_or(group.auto_load)
        {
            continue;
        }
        if group.scope != "both" && group.scope != if local { "local" } else { "remote" } {
            if selected.is_some() {
                return Err(format!("环境变量组「{}」不适用于当前执行位置", group.name));
            }
            continue;
        }
        result.extend(group.values.clone());
    }
    Ok(result)
}
pub fn resolved_body(
    body: &StepBody,
    project: &WorkProject,
    builtins: &TextMap,
) -> Result<StepBody, String> {
    let mut vars = project.variables.clone();
    vars.extend(builtins.clone());
    vars.insert("project.root".into(), project.root_dir.clone());
    vars.insert("project.name".into(), project.name.clone());
    let mut value = serde_json::to_value(body).map_err(|e| e.to_string())?;
    let config = value["config"].as_object_mut().ok_or("执行配置无效")?;
    if matches!(body, StepBody::LocalCommand(_) | StepBody::RemoteCommand(_)) {
        let local = matches!(body, StepBody::LocalCommand(_));
        let selected = config
            .get("environment_set_ids")
            .and_then(|v| serde_json::from_value::<Vec<String>>(v.clone()).ok());
        config.insert(
            "execution_env".into(),
            serde_json::to_value(environment(project, local, selected.as_ref())?).unwrap(),
        );
        let script = config
            .get("source")
            .and_then(|v| v.get("type"))
            .and_then(|v| v.as_str())
            == Some("script");
        if script {
            let source = config
                .get_mut("source")
                .unwrap()
                .as_object_mut()
                .ok_or("脚本配置无效")?;
            for key in ["path", "arguments"] {
                let text = source
                    .get(key)
                    .and_then(|v| v.as_str())
                    .ok_or("脚本路径或参数无效")?;
                source.insert(key.into(), resolve(text, &vars)?.into());
            }
            if source["path"].as_str().unwrap_or("").trim().is_empty() {
                return Err("请填写脚本文件路径".into());
            }
        } else {
            let command = resolve(
                config.get("command").and_then(|v| v.as_str()).unwrap_or(""),
                &vars,
            )?;
            if command.trim().is_empty() {
                return Err("命令不能为空".into());
            }
            config.insert("command".into(), command.into());
        }
        if let Some(interpreter) = config
            .get_mut("interpreter")
            .and_then(|v| v.as_object_mut())
        {
            for key in ["executable", "command_args", "script_args"] {
                let text = interpreter
                    .get(key)
                    .and_then(|v| v.as_str())
                    .ok_or("解释器配置无效")?;
                interpreter.insert(key.into(), resolve(text, &vars)?.into());
            }
            if interpreter["executable"]
                .as_str()
                .unwrap_or("")
                .trim()
                .is_empty()
            {
                return Err("请填写解释器可执行文件路径".into());
            }
        } else if config.get("kind").and_then(|v| v.as_str()) == Some("Custom") {
            return Err("请配置自定义解释器".into());
        }
        let cwd = config
            .get("cwd")
            .and_then(|v| v.as_str())
            .filter(|v| !v.is_empty())
            .map(|v| resolve(v, &vars))
            .transpose()?
            .map(|cwd| {
                if local
                    && !cwd.contains("${steps.")
                    && std::path::Path::new(&cwd).is_relative()
                    && !project.root_dir.is_empty()
                {
                    std::path::Path::new(&project.root_dir)
                        .join(cwd)
                        .to_string_lossy()
                        .to_string()
                } else {
                    cwd
                }
            });
        config.insert(
            "cwd".into(),
            cwd.or_else(|| {
                if local && !project.root_dir.is_empty() {
                    Some(project.root_dir.clone())
                } else {
                    None
                }
            })
            .map(serde_json::Value::String)
            .unwrap_or(serde_json::Value::Null),
        );
    } else {
        for key in ["local_path", "remote_path"] {
            let text = config
                .get(key)
                .and_then(|v| v.as_str())
                .ok_or("传输路径无效")?;
            config.insert(key.into(), resolve(text, &vars)?.into());
        }
        if config["local_path"]
            .as_str()
            .unwrap_or("")
            .trim()
            .is_empty()
            || !config["remote_path"]
                .as_str()
                .unwrap_or("")
                .starts_with('/')
        {
            return Err("请填写本地路径及以 / 开头的远端路径".into());
        }
        if let Some(path) = config.get_mut("local_path") {
            let p = std::path::PathBuf::from(path.as_str().unwrap());
            if !path.as_str().unwrap_or("").contains("${steps.")
                && p.is_relative()
                && !project.root_dir.is_empty()
            {
                *path = std::path::Path::new(&project.root_dir)
                    .join(p)
                    .to_string_lossy()
                    .to_string()
                    .into();
            }
        }
    }
    serde_json::from_value(value).map_err(|e| e.to_string())
}
