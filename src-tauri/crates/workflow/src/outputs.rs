use dts_core::*;
use std::collections::{BTreeMap, BTreeSet};
fn tokens() -> &'static regex::Regex {
    static REGEX: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    REGEX.get_or_init(|| regex::Regex::new(r"\$\$\{[^}]*\}|\$\{([^}]+)\}").unwrap())
}
pub fn refs(text: &str) -> Vec<(String, String)> {
    tokens()
        .captures_iter(text)
        .filter_map(|c| c.get(1))
        .filter_map(|m| m.as_str().strip_prefix("steps."))
        .filter_map(|key| key.rsplit_once('.'))
        .map(|(step, name)| (step.into(), name.into()))
        .collect()
}
pub fn step_refs(step: &WorkStep, project: &WorkProject) -> Vec<(String, String)> {
    let mut body = serde_json::to_value(&step.step_config.body).unwrap();
    if let Some(config) = body["config"].as_object_mut() {
        config.remove("execution_env");
    }
    let mut text = body.to_string();
    let mut seen = BTreeSet::new();
    for _ in 0..16 {
        let keys: Vec<_> = tokens()
            .captures_iter(&text)
            .filter_map(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .filter(|k| project.variables.contains_key(k) && !seen.contains(k))
            .collect();
        if keys.is_empty() {
            break;
        }
        for key in keys {
            seen.insert(key.clone());
            text.push_str(&project.variables[&key]);
        }
    }
    refs(&text)
}
pub fn validate(step: &WorkStep) -> Result<(), String> {
    if step.exports.len() > 64 {
        return Err("每步最多声明 64 个导出变量".into());
    }
    let mut names = BTreeSet::new();
    for export in &step.exports {
        if !crate::validate::env_key(&export.name) || !names.insert(&export.name) {
            return Err("步骤导出名称须为有效且不重复的变量名".into());
        }
        if export.source != "config" && export.source != "stdout" {
            return Err("步骤导出来源无效".into());
        }
        if export.source == "config"
            && !fields(&step.step_config.body).contains(&export.field.as_str())
        {
            return Err(format!("导出字段无效: {}", export.field));
        }
        if !export.pattern.is_empty() {
            let regex =
                regex::Regex::new(&export.pattern).map_err(|e| format!("导出正则无效: {e}"))?;
            if export.group >= regex.captures_len() {
                return Err("导出正则捕获组超出范围".into());
            }
        }
    }
    Ok(())
}
pub fn fields(body: &StepBody) -> Vec<&'static str> {
    match body {
        StepBody::Upload(_) | StepBody::Download(_) => vec!["local_path", "remote_path"],
        _ => vec![
            "command",
            "cwd",
            "source.path",
            "source.arguments",
            "interpreter.executable",
        ],
    }
}
/// Inject source dependencies before selection so "include prerequisites" also includes exports.
pub fn with_edges(w: &Workspace) -> Result<Workspace, String> {
    let mut next = w.clone();
    for (p, original) in next.projects.iter_mut().zip(&w.projects) {
        let steps: BTreeMap<_, _> = original
            .flows
            .iter()
            .flat_map(|f| &f.steps)
            .map(|s| (&s.step_id, s))
            .collect();
        for step in p.flows.iter_mut().flat_map(|f| &mut f.steps) {
            for (source, name) in step_refs(step, original) {
                let owner = steps
                    .get(&source)
                    .ok_or_else(|| format!("步骤导出来源不存在: {source}"))?;
                if source == step.step_id || !owner.exports.iter().any(|e| e.name == name) {
                    return Err(format!("步骤「{}」引用了无效导出: {name}", step.name));
                }
                if !step.depends_on.contains(&source) {
                    step.depends_on.push(source);
                }
            }
        }
    }
    Ok(next)
}
pub fn extract(
    definitions: &[StepExport],
    body: &StepBody,
    stdout: &str,
    overflow: bool,
) -> Result<TextMap, String> {
    let config = serde_json::to_value(body).unwrap()["config"].clone();
    let mut result = TextMap::new();
    for export in definitions {
        let mut value = if export.source == "stdout" {
            if overflow {
                return Err("stdout 超过导出上限 1 MiB, 请缩小命令输出".into());
            }
            stdout.to_string()
        } else {
            let pointer = format!("/{}", export.field.replace('.', "/"));
            config
                .pointer(&pointer)
                .and_then(|v| v.as_str())
                .ok_or_else(|| format!("导出字段没有值: {}", export.field))?
                .to_string()
        };
        if !export.pattern.is_empty() {
            let regex = regex::Regex::new(&export.pattern).map_err(|e| e.to_string())?;
            value = regex
                .captures(&value)
                .and_then(|c| c.get(export.group))
                .ok_or_else(|| format!("导出「{}」未匹配到捕获组", export.name))?
                .as_str()
                .to_string();
        }
        if export.trim {
            value = value.trim().to_string();
        }
        result.insert(export.name.clone(), value);
        if result.values().map(String::len).sum::<usize>() > 1024 * 1024 {
            return Err("单步骤导出值总计超过 1 MiB".into());
        }
    }
    Ok(result)
}
pub fn resolve_body(
    body: &StepBody,
    plan: &ExecutionPlan,
    instance: &str,
    values: &BTreeMap<String, TextMap>,
) -> Result<StepBody, String> {
    let context = &plan.steps[instance];
    let regex = tokens();
    let mut value = serde_json::to_value(body).unwrap();
    fn walk(
        value: &mut serde_json::Value,
        regex: &regex::Regex,
        plan: &ExecutionPlan,
        context: &LogicalStep,
        values: &BTreeMap<String, TextMap>,
    ) -> Result<(), String> {
        match value {
            serde_json::Value::String(text) => {
                let mut result = String::new();
                let mut end = 0;
                for c in regex.captures_iter(text) {
                    let m = c.get(0).unwrap();
                    if m.as_str().starts_with("$${steps.") {
                        result.push_str(&text[end..m.start()]);
                        result.push_str(&m.as_str()[1..]);
                        end = m.end();
                        continue;
                    }
                    let Some(key) = c.get(1).and_then(|m| m.as_str().strip_prefix("steps.")) else {
                        continue;
                    };
                    let (source, name) = key.rsplit_once('.').ok_or("导出引用格式错误")?;
                    let owner = plan
                        .steps
                        .values()
                        .find(|s| {
                            s.source_step_id.as_deref().unwrap_or(&s.step_id) == source
                                && s.binding_id == context.binding_id
                                && s.project_id == context.project_id
                        })
                        .ok_or("导出来源不在相同运行目标中")?;
                    let replacement = values
                        .get(&owner.step_id)
                        .and_then(|map| map.get(name))
                        .ok_or_else(|| format!("步骤导出尚不可用: {source}.{name}"))?;
                    result.push_str(&text[end..m.start()]);
                    if result.len().saturating_add(replacement.len()) > 1024 * 1024 {
                        return Err("步骤导出替换后字段超过 1 MiB".into());
                    }
                    result.push_str(replacement);
                    end = m.end();
                }
                result.push_str(&text[end..]);
                *text = result;
            }
            serde_json::Value::Object(map) => {
                for (key, v) in map.iter_mut() {
                    if !["execution_env", "config_id", "binding_id"].contains(&key.as_str()) {
                        walk(v, regex, plan, context, values)?;
                    }
                }
            }
            serde_json::Value::Array(items) => {
                for v in items {
                    walk(v, regex, plan, context, values)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    walk(&mut value, &regex, plan, context, values)?;
    let mut body: StepBody = serde_json::from_value(value).map_err(|e| e.to_string())?;
    let root = &plan
        .projects
        .iter()
        .find(|p| p.project_id == context.project_id)
        .ok_or("项目定义不存在")?
        .root_dir;
    let join = |path: &mut String| {
        if !root.is_empty() && std::path::Path::new(path).is_relative() {
            *path = std::path::Path::new(root)
                .join(&*path)
                .to_string_lossy()
                .to_string();
        }
    };
    match &mut body {
        StepBody::LocalCommand(config) => {
            if let Some(cwd) = &mut config.cwd {
                join(cwd);
            }
        }
        StepBody::Upload(config) | StepBody::Download(config) => join(&mut config.local_path),
        _ => {}
    }
    Ok(body)
}
