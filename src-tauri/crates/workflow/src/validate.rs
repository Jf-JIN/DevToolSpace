use dts_core::*;
use std::collections::BTreeSet;
pub fn env_key(key: &str) -> bool {
    let mut bytes = key.bytes();
    matches!(bytes.next(), Some(b'a'..=b'z' | b'A'..=b'Z' | b'_'))
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}
fn name(value: &str) -> Result<(), String> {
    if value.trim().is_empty() || value.chars().count() > 64 || value.contains('\0') {
        Err("名称应为 1–64 个字符".into())
    } else {
        Ok(())
    }
}
fn identity(value: &str, ids: &mut BTreeSet<String>) -> Result<(), String> {
    if value.trim().is_empty()
        || value.len() > 200
        || value.contains('@')
        || !ids.insert(value.into())
    {
        Err("配置中存在空白、过长或重复的对象 ID".into())
    } else {
        Ok(())
    }
}
pub fn validate_policy(p: &StepPolicy) -> Result<(), String> {
    if p.timeout > 86400 || p.max_retries > 10 || p.retry_delay > 3600 {
        Err("超时或重试参数超出允许范围".into())
    } else {
        Ok(())
    }
}
fn targets(value: Option<&TargetSelection>, allowed: &[String]) -> Result<(), String> {
    if let Some(TargetSelection::Selected { binding_ids }) = value {
        if binding_ids.is_empty()
            || binding_ids.iter().collect::<BTreeSet<_>>().len() != binding_ids.len()
            || binding_ids.iter().any(|id| !allowed.contains(id))
        {
            return Err("请指定至少一台范围内的目标服务器".into());
        }
    }
    Ok(())
}
pub fn validate_workspace(w: &Workspace) -> Result<(), String> {
    let value = serde_json::to_value(w).map_err(|e| e.to_string())?;
    fn contains_nul(value: &serde_json::Value) -> bool {
        match value {
            serde_json::Value::String(s) => s.contains('\0'),
            serde_json::Value::Array(a) => a.iter().any(contains_nul),
            serde_json::Value::Object(o) => {
                o.iter().any(|(k, v)| k.contains('\0') || contains_nul(v))
            }
            _ => false,
        }
    }
    if contains_nul(&value) {
        return Err("配置不能包含空字符".into());
    }
    if serde_json::to_vec(&value).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("工作区配置超过 8 MiB".into());
    }
    if w.schema_version != 1 {
        return Err(format!("不支持配置版本 {}", w.schema_version));
    }
    if !(1..=32).contains(&w.settings.max_concurrent) {
        return Err("最大并发任务数应在 1–32 之间".into());
    }
    if w.projects.len() > 1000 {
        return Err("项目数量超过 1000".into());
    }
    let envs: BTreeSet<_> = w
        .settings
        .environments
        .iter()
        .map(|e| e.name.as_str())
        .collect();
    if envs.is_empty()
        || envs.len() != w.settings.environments.len()
        || envs.iter().any(|s| s.trim().is_empty())
    {
        return Err("环境名称不能为空或重复".into());
    }
    let mut ids = BTreeSet::new();
    let groups: BTreeSet<_> = w.settings.project_groups.iter().collect();
    if groups.len() != w.settings.project_groups.len() || groups.len() > 1000 {
        return Err("项目组别重复或超过 1000 个".into());
    }
    for group in &w.settings.project_groups {
        name(group)?;
    }
    let mut project_names = BTreeSet::new();
    let mut flow_ids = BTreeSet::new();
    let mut step_ids = BTreeSet::new();
    let mut edges = 0usize;
    for p in &w.projects {
        if !p.project_group.is_empty() {
            name(&p.project_group)?;
        }
        name(&p.name)?;
        identity(&p.project_id, &mut ids)?;
        if !project_names.insert(p.name.trim()) || !envs.contains(p.environment.as_str()) {
            return Err("项目名称重复或项目环境不存在".into());
        }
        if p.variables.keys().any(|k| k.starts_with("project.")) {
            return Err("project.*、sys.*、steps.* 是内置或步骤导出名称".into());
        }
        let mut group_ids = BTreeSet::new();
        let mut group_names = BTreeSet::new();
        for e in &p.environment_sets {
            name(&e.name)?;
            if !group_ids.insert(&e.id)
                || !group_names.insert(&e.name)
                || !matches!(e.scope.as_str(), "local" | "remote" | "both")
                || e.values
                    .iter()
                    .any(|(k, v)| !env_key(k) || v.contains('\0'))
            {
                return Err("环境变量组配置无效".into());
            }
        }
        let binding_ids: Vec<_> = p
            .ssh_bindings
            .iter()
            .map(|s| s.binding_id.clone())
            .collect();
        let mut binding_names = BTreeSet::new();
        for b in &p.ssh_bindings {
            identity(&b.binding_id, &mut ids)?;
            name(&b.name)?;
            if !binding_names.insert(b.name.trim()) || !envs.contains(b.env_name.as_str()) {
                return Err("服务器名称重复或环境不存在".into());
            }
        }
        let mut flow_names = BTreeSet::new();
        for f in &p.flows {
            name(&f.name)?;
            identity(&f.flow_id, &mut ids)?;
            flow_ids.insert(f.flow_id.clone());
            if !flow_names.insert(f.name.trim()) {
                return Err("流程名称重复".into());
            }
            targets(f.targets.as_ref(), &binding_ids)?;
            let mut members = BTreeSet::new();
            let mut groups = BTreeSet::new();
            let mut previous = 0usize;
            for g in f.groups.iter().flatten() {
                name(&g.name)?;
                if g.id.is_empty() || !groups.insert(&g.id) || g.step_ids.is_empty() {
                    return Err("执行组配置无效".into());
                }
                for id in &g.step_ids {
                    if !members.insert(id) || !f.steps.iter().any(|s| &s.step_id == id) {
                        return Err("执行组成员重复或不存在".into());
                    }
                }
                edges = edges.saturating_add(if g.mode == GroupMode::Sequence {
                    previous + g.step_ids.len() - 1
                } else {
                    previous.saturating_mul(g.step_ids.len())
                });
                previous = if g.mode == GroupMode::Sequence {
                    1
                } else {
                    g.step_ids.len()
                };
                if edges > 200000 {
                    return Err("执行组依赖过多, 请拆分执行组".into());
                }
            }
            for s in &f.steps {
                name(&s.name)?;
                identity(&s.step_id, &mut ids)?;
                step_ids.insert(s.step_id.clone());
                validate_policy(&s.step_config.policy)?;
                crate::outputs::validate(s)?;
                edges = edges.saturating_add(s.depends_on.len());
                if edges > 200000 {
                    return Err("步骤依赖过多".into());
                }
                let allowed = match &f.targets {
                    Some(TargetSelection::Selected { binding_ids }) => binding_ids.clone(),
                    _ => binding_ids.clone(),
                };
                targets(s.targets.as_ref(), &allowed)?;
            }
        }
    }
    if step_ids.len() > 10000 {
        return Err("步骤数量超过 10000".into());
    }
    for p in &w.projects {
        for f in &p.flows {
            if f.depends_on.iter().any(|id| !flow_ids.contains(id)) {
                return Err("前置流程不存在".into());
            }
            for s in &f.steps {
                if s.depends_on.iter().any(|id| !step_ids.contains(id)) {
                    return Err("前置步骤不存在".into());
                }
            }
        }
    }
    Ok(())
}
