use crate::{validate_workspace, variables::resolved_body};
use dts_core::*;
use std::collections::{BTreeMap, BTreeSet};
pub fn flow_gates(flow: &WorkFlow) -> BTreeMap<String, Vec<DependencyGate>> {
    let mut result: BTreeMap<_, _> = flow
        .steps
        .iter()
        .map(|s| (s.step_id.clone(), Vec::new()))
        .collect();
    let Some(groups) = flow.groups.as_ref().filter(|g| !g.is_empty()) else {
        return result;
    };
    let active: BTreeSet<_> = flow
        .steps
        .iter()
        .filter(|s| s.enabled)
        .map(|s| s.step_id.clone())
        .collect();
    let mut groups: Vec<_> = groups
        .iter()
        .cloned()
        .map(|mut g| {
            g.step_ids.retain(|id| active.contains(id));
            g
        })
        .filter(|g| !g.step_ids.is_empty())
        .collect();
    let grouped: BTreeSet<_> = groups
        .iter()
        .flat_map(|g| g.step_ids.iter().cloned())
        .collect();
    for s in flow
        .steps
        .iter()
        .filter(|s| s.enabled && !grouped.contains(&s.step_id))
    {
        groups.push(ExecutionGroup {
            id: s.step_id.clone(),
            name: "后续步骤".into(),
            mode: GroupMode::Sequence,
            step_ids: vec![s.step_id.clone()],
        });
    }
    let mut previous: Option<&ExecutionGroup> = None;
    for group in &groups {
        for (index, id) in group.step_ids.iter().enumerate() {
            let gate = if group.mode == GroupMode::Sequence && index > 0 {
                Some(DependencyGate {
                    mode: GateMode::All,
                    step_ids: vec![group.step_ids[index - 1].clone()],
                })
            } else {
                previous.map(|p| DependencyGate {
                    mode: if p.mode == GroupMode::ParallelAny {
                        GateMode::Any
                    } else {
                        GateMode::All
                    },
                    step_ids: if p.mode == GroupMode::Sequence {
                        vec![p.step_ids.last().unwrap().clone()]
                    } else {
                        p.step_ids.clone()
                    },
                })
            };
            if let Some(gate) = gate {
                result.get_mut(id).unwrap().push(gate);
            }
        }
        previous = Some(group);
    }
    result
}
#[derive(Debug, PartialEq, Eq)]
pub enum GateState {
    Waiting,
    Ready,
    Blocked,
}
pub fn gate_state(
    plan: &ExecutionPlan,
    step: &str,
    states: &BTreeMap<String, TaskState>,
) -> GateState {
    let fallback = vec![DependencyGate {
        mode: GateMode::All,
        step_ids: plan.dependencies.get(step).cloned().unwrap_or_default(),
    }];
    let gates = plan.gates.get(step).unwrap_or(&fallback);
    let mut waiting = false;
    let settled = |id: &String| states.get(id).is_some_and(|s| s.terminal());
    let accepted = |id: &String| {
        states.get(id) == Some(&TaskState::Success)
            || (states.get(id) == Some(&TaskState::Failed)
                && plan.steps[id].fail_policy == FailPolicy::Continue)
            || (states.get(id) == Some(&TaskState::Skipped) && plan.steps[id].scope_skipped)
    };
    for g in gates {
        if g.step_ids.is_empty() {
            continue;
        }
        if g.mode == GateMode::Any {
            let eligible: Vec<_> = g
                .step_ids
                .iter()
                .filter(|id| !plan.steps[*id].scope_skipped)
                .collect();
            if eligible.iter().any(|id| accepted(id)) {
                continue;
            }
            if eligible.is_empty() {
                if g.step_ids.iter().all(settled) {
                    continue;
                }
                waiting = true;
            } else if eligible.iter().all(|id| settled(id)) {
                return GateState::Blocked;
            } else {
                waiting = true;
            }
        } else {
            if g.step_ids.iter().any(|id| settled(id) && !accepted(id)) {
                return GateState::Blocked;
            }
            if !g.step_ids.iter().all(settled) {
                waiting = true;
            }
        }
    }
    if waiting {
        GateState::Waiting
    } else {
        GateState::Ready
    }
}
fn targets(value: Option<&TargetSelection>, inherited: Vec<String>) -> Vec<String> {
    match value {
        Some(TargetSelection::Selected { binding_ids }) => binding_ids.clone(),
        _ => inherited,
    }
}
fn select(w: &Workspace, selection: &RunSelection) -> Result<Vec<WorkProject>, String> {
    if let RunSelection::Projects { project_ids } = selection {
        let result: Vec<_> = w
            .projects
            .iter()
            .filter(|p| project_ids.contains(&p.project_id))
            .cloned()
            .collect();
        if result.is_empty() || project_ids.iter().collect::<BTreeSet<_>>().len() != result.len() {
            return Err("请选择有效项目".into());
        }
        return Ok(result);
    }
    // Explicit single-step execution is independent of its saved enable toggle.
    let mut forced;
    let w = if let RunSelection::Step {
        project_id,
        flow_id,
        step_id,
        ..
    } = selection
    {
        forced = w.clone();
        if let Some(flow) = forced
            .projects
            .iter_mut()
            .find(|p| &p.project_id == project_id)
            .and_then(|p| p.flows.iter_mut().find(|f| &f.flow_id == flow_id))
        {
            flow.enable = true;
            if let Some(step) = flow.steps.iter_mut().find(|s| &s.step_id == step_id) {
                step.enabled = true;
            }
        }
        &forced
    } else {
        w
    };
    let (project_id, include) = match selection {
        RunSelection::Flows {
            project_id,
            include_dependencies,
            ..
        }
        | RunSelection::Step {
            project_id,
            include_dependencies,
            ..
        } => (project_id, *include_dependencies),
        _ => unreachable!(),
    };
    let project = w
        .projects
        .iter()
        .find(|p| &p.project_id == project_id)
        .ok_or("项目已不存在")?;
    let mut requested = BTreeSet::new();
    match selection {
        RunSelection::Step {
            flow_id, step_id, ..
        } => {
            let s = project
                .flows
                .iter()
                .find(|f| &f.flow_id == flow_id)
                .and_then(|f| f.steps.iter().find(|s| &s.step_id == step_id))
                .ok_or("步骤已不存在")?;
            if !s.enabled {
                return Err("请先启用步骤".into());
            }
            requested.insert(s.step_id.clone());
        }
        RunSelection::Flows { flow_ids, .. } => {
            if flow_ids.is_empty()
                || flow_ids
                    .iter()
                    .any(|id| !project.flows.iter().any(|f| &f.flow_id == id))
            {
                return Err("请选择有效流程".into());
            }
            for f in project
                .flows
                .iter()
                .filter(|f| flow_ids.contains(&f.flow_id))
            {
                if !f.enable {
                    return Err(format!("请先启用流程「{}」", f.name));
                }
                requested.extend(
                    f.steps
                        .iter()
                        .filter(|s| s.enabled)
                        .map(|s| s.step_id.clone()),
                );
            }
        }
        _ => unreachable!(),
    }
    let all: BTreeMap<_, _> = w
        .projects
        .iter()
        .flat_map(|p| {
            p.flows
                .iter()
                .flat_map(move |f| f.steps.iter().map(move |s| (s.step_id.clone(), (f, s))))
        })
        .collect();
    if include {
        let mut pending: Vec<_> = requested.iter().cloned().collect();
        while let Some(id) = pending.pop() {
            let (f, s) = all.get(&id).ok_or("前置步骤不存在")?;
            if !f.enable || !s.enabled {
                return Err("前置流程或步骤已禁用".into());
            }
            let mut deps = s.depends_on.clone();
            deps.extend(
                flow_gates(f)
                    .get(&id)
                    .into_iter()
                    .flatten()
                    .flat_map(|g| g.step_ids.iter().cloned()),
            );
            for fid in &f.depends_on {
                let predecessor = w
                    .projects
                    .iter()
                    .flat_map(|p| p.flows.iter())
                    .find(|f| &f.flow_id == fid && f.enable)
                    .ok_or("前置流程不存在或已禁用")?;
                deps.extend(
                    predecessor
                        .steps
                        .iter()
                        .filter(|s| s.enabled)
                        .map(|s| s.step_id.clone()),
                );
            }
            for dep in deps {
                if requested.insert(dep.clone()) {
                    pending.push(dep);
                }
            }
        }
    }
    Ok(w.projects
        .iter()
        .cloned()
        .filter_map(|mut p| {
            p.flows = p
                .flows
                .into_iter()
                .filter_map(|mut f| {
                    f.steps.retain(|s| requested.contains(&s.step_id));
                    if f.steps.is_empty() {
                        return None;
                    }
                    f.enable = true;
                    if let Some(groups) = f.groups.as_mut() {
                        for g in groups.iter_mut() {
                            g.step_ids.retain(|id| requested.contains(id));
                        }
                        groups.retain(|g| !g.step_ids.is_empty());
                    }
                    if !include {
                        f.depends_on.clear();
                        for s in &mut f.steps {
                            s.depends_on.clear();
                        }
                    }
                    Some(f)
                })
                .collect();
            if p.flows.is_empty() { None } else { Some(p) }
        })
        .collect())
}
pub fn build_plan(
    workspace: &Workspace,
    selection: &RunSelection,
) -> Result<ExecutionPlan, String> {
    validate_workspace(workspace)?;
    let expanded = crate::outputs::with_edges(workspace)?;
    let workspace = &expanded;
    let projects = select(workspace, selection)?;
    let builtins = crate::builtins::snapshot()?;
    let mut plan = ExecutionPlan {
        projects: projects.clone(),
        ..Default::default()
    };
    let flows: BTreeMap<_, _> = projects
        .iter()
        .flat_map(|p| {
            p.flows
                .iter()
                .filter(|f| f.enable)
                .map(|f| (f.flow_id.clone(), f))
        })
        .collect();
    let mut shared = BTreeMap::<String, String>::new();
    let flow_gate_map: BTreeMap<_, _> = flows
        .iter()
        .map(|(id, f)| (id.clone(), flow_gates(f)))
        .collect();
    let mut expanded_bytes = 0usize;
    let mut owners = BTreeMap::<String, Vec<(String, Option<String>)>>::new();
    let mut pending = Vec::new();
    for p in &projects {
        plan.bindings.extend(
            p.ssh_bindings
                .iter()
                .map(|b| (b.binding_id.clone(), b.clone())),
        );
        for f in p.flows.iter().filter(|f| f.enable) {
            let targets = targets(
                f.targets.as_ref(),
                p.ssh_bindings
                    .iter()
                    .map(|b| b.binding_id.clone())
                    .collect(),
            );
            let contexts: Vec<Option<String>> = if targets.is_empty() {
                vec![None]
            } else {
                targets.into_iter().map(Some).collect()
            };
            for (index, target) in contexts.iter().enumerate() {
                for s in f.steps.iter().filter(|s| s.enabled) {
                    let instance = if index == 0 {
                        s.step_id.clone()
                    } else {
                        format!("{}@{}", s.step_id, target.as_deref().unwrap_or(""))
                    };
                    let binding = p
                        .ssh_bindings
                        .iter()
                        .find(|b| Some(&b.binding_id) == target.as_ref());
                    let excluded = matches!(s.targets.as_ref(),Some(TargetSelection::Selected{binding_ids}) if !binding_ids.iter().any(|id|Some(id)==target.as_ref()));
                    let mut body = resolved_body(&s.step_config.body, p, &builtins)
                        .map_err(|e| format!("步骤「{}」: {e}", s.name))?;
                    let policy = &s.step_config.policy;
                    let interactive = match &body {
                        StepBody::LocalCommand(c) => c.interactive,
                        StepBody::RemoteCommand(c) => c.interactive,
                        _ => false,
                    };
                    if interactive && policy.reuse == ReusePolicy::ShareWithinRun {
                        return Err(format!("交互步骤「{}」应独立执行", s.name));
                    }
                    let remote = match &mut body {
                        StepBody::RemoteCommand(c) => Some(&mut c.binding_id),
                        StepBody::Upload(c) | StepBody::Download(c) => Some(&mut c.binding_id),
                        _ => None,
                    };
                    if let Some(id) = remote {
                        let b =
                            binding.ok_or_else(|| format!("步骤「{}」没有目标服务器", s.name))?;
                        if b.env_name != p.environment {
                            return Err("服务器环境与项目环境不一致".into());
                        }
                        *id = b.binding_id.clone();
                    }
                    let group = f
                        .groups
                        .iter()
                        .flatten()
                        .find(|g| g.step_ids.contains(&s.step_id));
                    plan.steps.insert(
                        instance.clone(),
                        LogicalStep {
                            step_id: instance.clone(),
                            source_step_id: Some(s.step_id.clone()),
                            project_id: p.project_id.clone(),
                            project_name: p.name.clone(),
                            flow_id: f.flow_id.clone(),
                            flow_name: f.name.clone(),
                            name: s.name.clone(),
                            fail_policy: policy.fail_policy.clone(),
                            binding_id: target.clone(),
                            server_name: binding.map(|b| b.name.clone()),
                            scope_skipped: excluded,
                            group_name: group.map(|g| g.name.clone()),
                            group_mode: group.map(|g| g.mode),
                        },
                    );
                    plan.order.push(instance.clone());
                    pending.push((instance.clone(), f, s, target.clone()));
                    owners
                        .entry(s.step_id.clone())
                        .or_default()
                        .push((instance.clone(), target.clone()));
                    let task_policy = TaskPolicy {
                        timeout: policy.timeout,
                        max_retries: policy.max_retries,
                        retry_delay: policy.retry_delay,
                    };
                    let mut effective = serde_json::to_value(&body).map_err(|e| e.to_string())?;
                    effective["config"]
                        .as_object_mut()
                        .unwrap()
                        .remove("config_id");
                    let key = serde_json::to_string(&(effective, &task_policy))
                        .map_err(|e| e.to_string())?;
                    expanded_bytes = expanded_bytes.saturating_add(key.len());
                    if expanded_bytes > 16 * 1024 * 1024 {
                        return Err("展开后的命令配置超过 16 MiB, 请缩小执行范围".into());
                    }
                    let task_id = if !excluded
                        && s.exports.is_empty()
                        && crate::outputs::step_refs(s, p).is_empty()
                        && policy.reuse == ReusePolicy::ShareWithinRun
                    {
                        shared.entry(key).or_insert_with(id).clone()
                    } else {
                        id()
                    };
                    plan.work_to_task.insert(instance.clone(), task_id.clone());
                    plan.units
                        .entry(task_id.clone())
                        .or_insert(TaskUnit {
                            unit_id: task_id,
                            config: TaskConfig {
                                body,
                                policy: task_policy,
                            },
                            source_steps: Vec::new(),
                            unit_state: TaskState::Pending,
                            result: None,
                        })
                        .source_steps
                        .push(instance);
                    if plan.order.len() > 20000 {
                        return Err("展开后的逻辑步骤超过 20000".into());
                    }
                }
            }
        }
    }
    let mut edge_count = 0usize;
    for (instance, f, s, target) in pending {
        if !plan.steps[&instance].scope_skipped {
            let project = projects
                .iter()
                .find(|p| p.project_id == plan.steps[&instance].project_id)
                .unwrap();
            for (source, _) in crate::outputs::step_refs(s, project) {
                if !owners.get(&source).is_some_and(|instances| {
                    instances
                        .iter()
                        .any(|(id, context)| context == &target && !plan.steps[id].scope_skipped)
                }) {
                    return Err(format!(
                        "步骤「{}」的导出来源在当前目标中不可用, 请检查流程与步骤的目标范围",
                        s.name
                    ));
                }
            }
        }
        let expand = |source: &String| -> Result<Vec<String>, String> {
            let instances = owners
                .get(source)
                .ok_or_else(|| format!("步骤「{}」依赖未选择或禁用的步骤", s.name))?;
            let same: Vec<_> = instances
                .iter()
                .filter(|(_, t)| t == &target)
                .map(|(id, _)| id.clone())
                .collect();
            Ok(if same.is_empty() {
                instances.iter().map(|(id, _)| id.clone()).collect()
            } else {
                same
            })
        };
        let mut gates = Vec::new();
        for g in flow_gate_map[&f.flow_id]
            .get(&s.step_id)
            .into_iter()
            .flatten()
        {
            let mut members = Vec::new();
            for source in &g.step_ids {
                members.extend(expand(source)?);
                if members.len() > 200000 {
                    return Err("步骤依赖展开过多, 请拆分执行组".into());
                }
            }
            gates.push(DependencyGate {
                mode: g.mode.clone(),
                step_ids: members,
            });
        }
        let mut explicit = s.depends_on.clone();
        for fid in &f.depends_on {
            let predecessor = flows.get(fid).ok_or("前置流程未启用或未选择")?;
            let enabled: Vec<_> = predecessor
                .steps
                .iter()
                .filter(|s| s.enabled)
                .map(|s| s.step_id.clone())
                .collect();
            if enabled.is_empty() {
                return Err("前置流程没有可执行步骤".into());
            }
            explicit.extend(enabled);
        }
        if !explicit.is_empty() {
            let mut members = BTreeSet::new();
            for source in &explicit {
                members.extend(expand(source)?);
            }
            gates.push(DependencyGate {
                mode: GateMode::All,
                step_ids: members.into_iter().collect(),
            });
        }
        edge_count += gates.iter().map(|g| g.step_ids.len()).sum::<usize>();
        if edge_count > 200000 {
            return Err("展开后的依赖超过 200000 条, 请拆分执行范围".into());
        }
        plan.dependencies.insert(
            instance.clone(),
            gates
                .iter()
                .flat_map(|g| g.step_ids.iter().cloned())
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect(),
        );
        plan.gates.insert(instance, gates);
    }
    if plan.order.is_empty() {
        return Err("没有可执行步骤".into());
    }
    let index: BTreeMap<_, _> = plan
        .order
        .iter()
        .enumerate()
        .map(|(i, id)| (id.clone(), i))
        .collect();
    let mut degree: BTreeMap<_, _> = plan
        .dependencies
        .iter()
        .map(|(id, deps)| (id.clone(), deps.len()))
        .collect();
    let mut successors = BTreeMap::<String, Vec<String>>::new();
    for (id, deps) in &plan.dependencies {
        for dep in deps {
            successors.entry(dep.clone()).or_default().push(id.clone());
        }
    }
    let mut ready: BTreeSet<_> = plan
        .order
        .iter()
        .filter(|id| degree[*id] == 0)
        .map(|id| (index[id], id.clone()))
        .collect();
    let mut sorted = Vec::new();
    while let Some((_, id)) = ready.pop_first() {
        for next in successors.get(&id).into_iter().flatten() {
            let count = degree.get_mut(next).unwrap();
            *count -= 1;
            if *count == 0 {
                ready.insert((index[next], next.clone()));
            }
        }
        sorted.push(id);
    }
    if sorted.len() != plan.order.len() {
        return Err("步骤或流程依赖存在循环".into());
    }
    plan.order = sorted;
    if serde_json::to_vec(&plan).map_err(|e| e.to_string())?.len() > 4 * 1024 * 1024 {
        return Err("执行计划超过 4 MiB, 请缩小本次执行范围".into());
    }
    Ok(plan)
}
