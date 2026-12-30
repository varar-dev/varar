//! Planning and running examples, plus the adapter display-name rule.

use std::any::Any;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use varar_core::diagnostics::DiagnosticLevels;
use varar_core::error::StepFailure;
use varar_core::execute::{ExecutePorts, ImageResolver, collect_examples};
use varar_core::parse::parse;
use varar_core::plan::{ExecutionPlan, plan_with_levels};
use varar_core::reference::OathWorkspace;
use varar_core::registry::Registry;
use varar_core::release::RunContext;

/// Plans one oath with every configurable diagnostic at its default level —
/// for a caller with no config in hand. A run plans with
/// [`plan_oath_with_levels`], so the config's `diagnostics` decides.
pub fn plan_oath(
    name: &str,
    source: &str,
    registry: &Registry,
    workspace: &OathWorkspace,
) -> ExecutionPlan {
    plan_oath_with_levels(name, source, registry, workspace, &DiagnosticLevels::default())
}

/// Plans one oath. `levels` is the config's `diagnostics`: the level of each
/// configurable diagnostic it names. `workspace` carries every other oath in the project plus the
/// sections a reference block consumes (ADR 0016); it is required because an
/// adapter that omitted it would run consumed sections as standalone examples,
/// which is green and wrong.
pub fn plan_oath_with_levels(
    name: &str,
    source: &str,
    registry: &Registry,
    workspace: &OathWorkspace,
    levels: &DiagnosticLevels,
) -> ExecutionPlan {
    plan_with_levels(&parse(name, source), registry, workspace, levels)
}

/// The per-example display names. libtest is a flat reporter, so each is the
/// example's name alone (ADR 0017) — already unique within an oath, except for
/// header-bound rows of different tables with equal cells, which still get a
/// `[n]` suffix so every trial name stays distinct.
pub fn example_names(plan: &ExecutionPlan) -> Vec<String> {
    let mut seen: HashMap<String, usize> = HashMap::new();
    plan.examples
        .iter()
        .map(|ex| {
            let base = ex.name.clone();
            let idx = *seen.get(&base).unwrap_or(&0);
            seen.insert(base.clone(), idx + 1);
            if idx == 0 {
                base
            } else {
                format!("{base}[{idx}]")
            }
        })
        .collect()
}

/// Run a single example by index. `context_factory` maps a step file to its
/// fresh initial state, given the example's run context. When the example
/// ends, each state is released by dropping it, last created first (ADR 0021);
/// a release error fails the example, beside its own failure.
pub fn run_example(
    plan: &ExecutionPlan,
    context_factory: &dyn Fn(&str, &RunContext) -> Rc<dyn Any>,
    index: usize,
) -> Result<(), StepFailure> {
    run_example_in_group(plan, context_factory, index, None, None)
}

/// As [`run_example`], in a run that picked `group` with `VARAR_GROUP` (ADR
/// 0020): the factory finds it on the run context.
///
/// `root` is the project's directory, the one varar.config.json is in: an
/// image block's file (ADR 0023) is resolved against it, so the project's
/// comparator gets a path it can open. `None` → the path as planned.
pub fn run_example_in_group(
    plan: &ExecutionPlan,
    context_factory: &dyn Fn(&str, &RunContext) -> Rc<dyn Any>,
    index: usize,
    group: Option<&str>,
    root: Option<&Path>,
) -> Result<(), StepFailure> {
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: group.map(str::to_string),
        create_context: Some(Box::new(|file: &str, run: &RunContext| context_factory(file, run))),
        release_context: None,
        observer: None,
        resolve_image: root.map(|root| -> ImageResolver {
            Box::new(move |path: &str| root.join(path).to_string_lossy().into_owned())
        }),
    };
    collect_examples(plan, &ports)[index].run()
}
