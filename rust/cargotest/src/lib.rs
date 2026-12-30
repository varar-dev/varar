//! `varar-cargotest` — the `cargo test` adapter (ADR 0007).
//!
//! Turns every Markdown example matched by `varar.config.json` into one
//! `libtest-mimic` test, reported/filtered/listed by `cargo test` like a native
//! `#[test]`. varar-core is single-threaded (`Rc`, not `Send`), so each test body
//! captures only owned `Send` data — the oath path/source plus `fn` pointers to
//! the step registry + context factory — and **re-derives its one example
//! thread-locally**: each test thread plans an oath the first time it runs one
//! of its examples and keeps that plan for the rest, then runs index `i`. No
//! `Rc` value crosses a thread boundary.
//!
//! Usage from a consumer's `tests/oaths.rs` (with `harness = false`):
//! ```ignore
//! fn main() {
//!     varar_cargotest::run(
//!         std::path::Path::new(env!("CARGO_MANIFEST_DIR")),
//!         my_steps::build_registry,   // fn() -> Registry
//!         my_steps::context_value,    // fn(&str) -> Value
//!     );
//! }
//! ```
#![allow(clippy::result_large_err)]

use std::any::Any;
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use libtest_mimic::{Arguments, Completion, Failed, Trial};
use varar_core::diagnostics::{DiagnosticLevels, Severity};
use varar_core::drift::{self, prune_baselines, reconcile_drift};
use varar_core::failure::{produced_files, to_example_failures};
use varar_core::parse::parse;
use varar_core::plan::ExecutionPlan;
use varar_core::reference::{OathWorkspace, build_workspace};
use varar_core::registry::Registry;
pub use varar_core::release::RunContext;
use varar_core::result::{ExampleResult, Status};
use varar_core::select::{ResolvedSelector, SelectableExample, select_examples};
use varar_runner::{
    FileBaselineStore, Results, example_names, find_oaths, group_from_env, plan_oath,
    plan_oath_with_levels, render_failure, resolve_group, run_example, run_example_in_group,
};

/// Build a registry (`fn`, not a closure — must be `Send + Copy`).
pub type BuildRegistry = fn() -> Registry;
/// Map a step file to its fresh initial state. A factory may also take the
/// example's [`RunContext`] — `fn(&str, &RunContext) -> Rc<dyn Any>` — to keep
/// for its state's `drop` (ADR 0021); see [`StateFactory`].
pub type ContextFactory = fn(&str) -> Rc<dyn Any>;

/// A state factory the adapter accepts: a `fn(&str) -> Rc<dyn Any>`, or a
/// `fn(&str, &RunContext) -> Rc<dyn Any>` for a state that wants to see, when
/// it is dropped, whether the example failed. Any `fn` item of either shape
/// (or a capture-less closure) will do: it must be `Copy + Send + Sync`, since
/// every test thread calls it.
///
/// When an example ends, each state it created is dropped, last created first
/// (a state a stimulus replaced is kept until then, too);
/// a panic in `drop` is a release error, reported beside the example's own
/// failure (ADR 0021). `M` only tells the two shapes apart.
pub trait StateFactory<M>: Copy + Send + Sync + 'static {
    /// The fresh state of the step file `file`, for one example.
    fn create(&self, file: &str, run: &RunContext) -> Rc<dyn Any>;
}

/// [`StateFactory`] marker: a factory that takes no run context.
pub struct WithoutRunContext;
/// [`StateFactory`] marker: a factory that takes the example's run context.
pub struct WithRunContext;

impl<F> StateFactory<WithoutRunContext> for F
where
    F: Fn(&str) -> Rc<dyn Any> + Copy + Send + Sync + 'static,
{
    fn create(&self, file: &str, _run: &RunContext) -> Rc<dyn Any> {
        self(file)
    }
}

impl<F> StateFactory<WithRunContext> for F
where
    F: Fn(&str, &RunContext) -> Rc<dyn Any> + Copy + Send + Sync + 'static,
{
    fn create(&self, file: &str, run: &RunContext) -> Rc<dyn Any> {
        self(file, run)
    }
}

/// Re-derive and run one example by index: build the registry, plan the oath,
/// run example `index`. Kept public so it is unit-testable; the trials use a
/// per-thread plan cache instead (see [`cached_run`]).
pub fn run_one<M>(
    oath_file: &str,
    source: &str,
    rel: &str,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
    index: usize,
    workspace: &OathWorkspace,
) -> Result<(), String> {
    let registry = build_registry();
    let execution = plan_oath(oath_file, source, &registry, workspace);
    let context_factory = move |file: &str, run: &RunContext| context.create(file, run);
    run_example(&execution, &context_factory, index)
        .map_err(|failure| render_failure(&failure, source, rel))
}

/// What every oath of one run is planned with, read once on the main thread:
/// the project's other oaths (ADR 0016), and the level of each configurable
/// diagnostic, as the config's `diagnostics` gives it.
struct Planning {
    workspace: Arc<OathWorkspace>,
    levels: DiagnosticLevels,
    /// Where an image block's file is (ADR 0023): the project's comparator
    /// opens it, so it gets the path from here.
    root: PathBuf,
}

/// One oath's plan, as a test thread made it, with what it was made from.
struct PlannedOath {
    build_registry: BuildRegistry,
    source: Arc<str>,
    planning: Arc<Planning>,
    execution: Rc<varar_core::plan::ExecutionPlan>,
}

thread_local! {
    /// Plans by oath path, one cache per test thread. A plan holds `Rc`s, so it
    /// cannot cross threads, but every example a thread runs from the same oath
    /// can share one. Without it each example re-built the registry and
    /// re-planned its whole oath, so an oath cost its length times its number
    /// of examples (#130).
    static PLANS: RefCell<HashMap<Arc<str>, PlannedOath>> = RefCell::new(HashMap::new());
}

/// Run example `index` of `oath_file`, planning the oath at most once per
/// thread. A cached plan is reused only for the very same source, planning and
/// registry builder; the cache holds the `Arc`s it compares, so their addresses
/// cannot be reused by anything else while it does. Yields the structural
/// failure rather than its rendered text — the run-result payload needs the
/// failure itself, since that is what carries the anchor the executor attached
/// (ADR 0014).
fn cached_run<M>(
    oath_file: &Arc<str>,
    source: &Arc<str>,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
    index: usize,
    planning: &Arc<Planning>,
    group: Option<&str>,
) -> Result<(), varar_core::error::StepFailure> {
    let execution = PLANS.with(|plans| {
        if let Some(cached) = plans.borrow().get(oath_file)
            && std::ptr::fn_addr_eq(cached.build_registry, build_registry)
            && Arc::ptr_eq(&cached.source, source)
            && Arc::ptr_eq(&cached.planning, planning)
        {
            return Rc::clone(&cached.execution);
        }
        let registry = build_registry();
        let execution = Rc::new(plan_oath_with_levels(
            oath_file,
            source,
            &registry,
            &planning.workspace,
            &planning.levels,
        ));
        plans.borrow_mut().insert(
            Arc::clone(oath_file),
            PlannedOath {
                build_registry,
                source: Arc::clone(source),
                planning: Arc::clone(planning),
                execution: Rc::clone(&execution),
            },
        );
        execution
    });
    let context_factory = move |file: &str, run: &RunContext| context.create(file, run);
    run_example_in_group(&execution, &context_factory, index, group, Some(&planning.root))
}

/// The failing trial each error-severity plan diagnostic becomes (ADR 0016), as
/// `(name, message)`: an authoring mistake — an ambiguous step, a broken
/// reference — fails the run, because the oath may plan to no example at all
/// and a suite must not go green having checked nothing. Named and worded the
/// same in every port (`collectVararExamples` in `@varar/vitest`). They write
/// no run record: the run result records examples only.
pub fn diagnostic_failures(rel: &str, execution: &ExecutionPlan) -> Vec<(String, String)> {
    execution
        .diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Error)
        .map(|d| {
            (
                format!("{rel}::varar:diagnostic:{}", d.code.as_str()),
                format!("{rel}:{}:{}: {}", d.span.start_line, d.span.start_col, d.message),
            )
        })
        .collect()
}

/// Enumerate every example (and any drift) as `libtest-mimic` trials. Drift is
/// reconciled here, on the main thread: a clean run rewrites `varar.lock`;
/// `VARAR_UPDATE=1` accepts drift instead of failing.
pub fn trials<M>(
    root: &Path,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
) -> Vec<Trial> {
    let (trials, notices) = trials_and_notices(root, build_registry, context);
    print_notices(&notices);
    trials
}

/// Every example (and any drift) as trials, in a run that picked `group` with
/// `VARAR_GROUP` (ADR 0020) — `None` runs every example. An example outside the
/// group becomes a trial that ignores itself as it runs — `cargo test` reports
/// it `ignored` whatever flags it was given, never `ok` — and records itself in
/// `results` as skipped. Only the trials `cargo test` ran are recorded, in the
/// group or not, so a name filter shrinks the record alike for both. Planning,
/// diagnostics and drift still cover every example, whatever the group.
///
/// `Err` — before any example runs — when the config declares no such group,
/// its selection file is missing, or a line of it selects nothing.
pub fn trials_in_group<M>(
    root: &Path,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
    group: Option<&str>,
    results: &Arc<Mutex<Results>>,
) -> Result<(Vec<Trial>, Vec<String>), String> {
    trials_recording(root, build_registry, context, group, results)
}

/// As [`trials`], but returning the new-example notices (#120) instead of
/// printing them: one line per paragraph that became an example since the
/// baseline this run rewrote. Never gated — [`run`] prints them to stderr.
pub fn trials_and_notices<M>(
    root: &Path,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
) -> (Vec<Trial>, Vec<String>) {
    let group = group_from_env();
    let results = Arc::new(Mutex::new(Results::in_group(group.clone())));
    trials_recording(root, build_registry, context, group.as_deref(), &results)
        .unwrap_or_else(|e| panic!("{e}"))
}

fn print_notices(notices: &[String]) {
    for notice in notices {
        eprintln!("{notice}");
    }
}

/// As [`trials_and_notices`], but recording each example's outcome into
/// `results` so the harness can persist them once the run is over.
fn trials_recording<M>(
    root: &Path,
    build_registry: BuildRegistry,
    context: impl StateFactory<M>,
    group: Option<&str>,
    results: &Arc<Mutex<Results>>,
) -> Result<(Vec<Trial>, Vec<String>), String> {
    let config = varar_config::read_config(root)?;
    let update = matches!(std::env::var("VARAR_UPDATE").as_deref(), Ok("1") | Ok("true"));
    let mut trials = Vec::new();
    let mut notices = Vec::new();
    let oaths = find_oaths(&config, root);

    // Drop baselines for oaths the config no longer discovers. Reconciliation is
    // per-oath and never sees a path that has gone, so the lock would otherwise
    // accumulate dead entries forever (#70). Once per run, keyed off the config
    // globs — which here IS the full set, since `trials` always discovers
    // everything (`cargo test <filter>` filters the trials, not the discovery).
    let keep: Vec<String> = oaths
        .iter()
        .map(|p| {
            p.strip_prefix(root)
                .unwrap_or(p)
                .to_string_lossy()
                .replace('\\', "/")
        })
        .collect();

    // The group this run picked (ADR 0020), resolved before anything is
    // touched: an undeclared group or a missing selection file fails the run
    // before any example runs.
    let selector = match group {
        Some(group) => Some(resolve_group(root, &config, group, &keep)?),
        None => None,
    };

    prune_baselines(&mut FileBaselineStore::new(root), &keep, update);

    // Whether a section is a standalone example depends on whether another oath
    // references it, which is whole-project knowledge (ADR 0016). Built from the
    // config globs — the full set, for the same reason baseline pruning is.
    let workspace = Arc::new(project_workspace(&oaths, root));

    // The level of each configurable diagnostic, as the config's `diagnostics`
    // gives it: at `error`, an example with no sensor is a plan error, and
    // fails the run like any other (`diagnostic_failures`).
    let planning = Arc::new(Planning {
        workspace: Arc::clone(&workspace),
        levels: config.diagnostics.clone(),
        root: root.to_path_buf(),
    });

    // Every oath is planned before any trial is made, so the group selects
    // from the whole project at once — and a selection that fails, fails the
    // run before any example runs. An oath's identity is its workspace-relative
    // POSIX path (`keep`), not its basename: `doc.path` means the same string
    // in every port, so a relative reference from one oath to another resolves
    // alike and two same-named oaths stay distinct (ADR 0016).
    let planned: Vec<(String, String, ExecutionPlan)> = oaths
        .iter()
        .zip(&keep)
        .map(|(oath_path, rel)| {
            let source = std::fs::read_to_string(oath_path).unwrap_or_default();
            let registry = build_registry();
            let execution =
                plan_oath_with_levels(rel, &source, &registry, &workspace, &planning.levels);
            (rel.clone(), source, execution)
        })
        .collect();
    let selected = match &selector {
        Some(selector) => Some(selected_examples(selector, &planned)?),
        None => None,
    };
    let group: Option<Arc<str>> = group.map(Arc::from);

    for (rel, source, execution) in planned {
        for (name, message) in diagnostic_failures(&rel, &execution) {
            trials.push(Trial::test(name, move || Err(Failed::from(message))));
        }
        // Shared by every trial of this oath: the source and path are not
        // copied per example, and they are what a thread's cached plan is
        // matched against (see `cached_run`).
        let rel_arc: Arc<str> = Arc::from(rel.as_str());
        let source_arc: Arc<str> = Arc::from(source.as_str());
        let referenced = Arc::new(referenced_sources(&execution, &workspace));

        for (index, display) in example_names(&execution).into_iter().enumerate() {
            let (path, src) = (Arc::clone(&rel_arc), Arc::clone(&source_arc));
            let referenced = Arc::clone(&referenced);
            let example = &execution.examples[index];
            let name = example.name.clone();
            // Lines in THIS oath. A step a reference block spliced in from
            // another oath (ADR 0016) contributes none: its line belongs to
            // that document, and a line-wash renderer would decorate an
            // unrelated sentence here.
            let mut lines: Vec<usize> = example
                .steps
                .iter()
                .filter(|s| s.doc_path.is_none())
                .map(|s| s.match_span.start_line)
                .collect();
            lines.dedup();
            let trial_name = format!("{rel}::{display}");
            if let Some(selected) = &selected
                && !selected.contains(&(rel.clone(), example.key.clone()))
            {
                // Outside the group: skipped. The trial ignores itself as it
                // runs instead of carrying libtest's ignored flag, so no flag
                // makes it pass: `--ignored` and `--include-ignored` run a
                // flagged trial, and its empty body passed having checked
                // nothing (#194). It records itself as it runs, like every
                // other example, so a name filter that leaves it out leaves it
                // out of the record too (#195).
                let recorder = Arc::clone(results);
                let reason = format!("not in group {}", group.as_deref().unwrap_or_default());
                trials.push(Trial::ignorable_test(trial_name, move || {
                    if let Ok(mut results) = recorder.lock() {
                        let skipped = ExampleResult {
                            name,
                            status: Status::Skipped,
                            lines,
                            failure: None,
                            release_failures: Vec::new(),
                        };
                        results.record(&path, &src, skipped, &referenced);
                    }
                    Ok(Completion::ignored_with(reason))
                }));
                continue;
            }
            let recorder = Arc::clone(results);
            let planning = Arc::clone(&planning);
            let group = group.clone();
            trials.push(Trial::test(trial_name, move || {
                let outcome = cached_run(
                    &path,
                    &src,
                    build_registry,
                    context,
                    index,
                    &planning,
                    group.as_deref(),
                );
                let recorded = match &outcome {
                    Ok(()) => ExampleResult {
                        name: name.clone(),
                        status: Status::Passed,
                        lines: lines.clone(),
                        failure: None,
                        release_failures: Vec::new(),
                    },
                    // What failed in the steps, and what failed while
                    // releasing the state — either fails the example (ADR 0021).
                    Err(failure) => {
                        let first_line = lines.first().copied().unwrap_or(0) as i64;
                        let (own, released) = to_example_failures(failure, &path, first_line);
                        ExampleResult {
                            name: name.clone(),
                            status: Status::Failed,
                            lines: lines.clone(),
                            failure: own,
                            release_failures: released,
                        }
                    }
                };
                if let Ok(mut results) = recorder.lock() {
                    results.record(&path, &src, recorded, &referenced);
                    if let Err(failure) = &outcome {
                        results.produce(produced_files(failure));
                    }
                }
                outcome.map_err(|failure| Failed::from(render_failure(&failure, &src, &path)))
            }));
        }

        // Drift reconciliation (main thread): rewrites the baseline on a clean
        // run; each drifted paragraph becomes a failing trial (ADR 0002). A
        // rewrite also reports the paragraphs that became examples (#120).
        let mut store = FileBaselineStore::new(root);
        let doc = parse(&rel, &source);
        let reconciled = reconcile_drift(&mut store, &rel, &doc, &execution, update);
        notices.extend(
            reconciled
                .new_examples
                .iter()
                .map(|example| drift::new_example_notice(&rel, example)),
        );
        for drifted in reconciled.drifts {
            let message = drift::message(&drifted);
            trials.push(Trial::test(format!("{rel}::varar:drift:{}", drifted.line), move || {
                Err(Failed::from(message))
            }));
        }
    }
    Ok((trials, notices))
}

/// The `(oath path, key)` of every example the group selects, chosen from the
/// whole project at once. A selection file line that selects nothing is an
/// error (ADR 0020): the selection must not shrink quietly.
fn selected_examples(
    selector: &ResolvedSelector,
    planned: &[(String, String, ExecutionPlan)],
) -> Result<HashSet<(String, String)>, String> {
    let selectable: Vec<SelectableExample> = planned
        .iter()
        .flat_map(|(rel, _, execution)| {
            execution.examples.iter().map(|ex| SelectableExample {
                oath_path: rel.clone(),
                key: ex.key.clone(),
                tags: ex.tags.clone(),
            })
        })
        .collect();
    let chosen = select_examples(selector, &selectable).map_err(|e| e.message)?;
    Ok(chosen
        .into_iter()
        .map(|ex| (ex.oath_path.clone(), ex.key.clone()))
        .collect())
}

/// The `harness = false` entry point: parse `cargo test` args, build the trials,
/// run, and exit with the appropriate status. Never returns.
pub fn run<M>(root: &Path, build_registry: BuildRegistry, context: impl StateFactory<M>) {
    let args = Arguments::from_args();
    let group = group_from_env();
    let results = Arc::new(Mutex::new(Results::in_group(group.clone())));
    let (trials, notices) =
        match trials_recording(root, build_registry, context, group.as_deref(), &results) {
            Ok(made) => made,
            // A broken config or group fails the run before any example runs.
            Err(message) => {
                eprintln!("error: {message}");
                std::process::exit(101);
            }
        };
    let conclusion = libtest_mimic::run(&args, trials);
    // `cargo test` has no end-of-run hook, so this is the moment: every trial has
    // finished, and nothing has exited yet (ADR 0014). Listing runs nothing, so
    // it records nothing either.
    if !args.list
        && let Ok(mut results) = results.lock()
    {
        results.flush_all(root);
    }
    // After the test output, where it is seen rather than scrolled past.
    print_notices(&notices);
    conclusion.exit();
}

/// Parse every discovered oath so references resolve and consumed sections are
/// recognised (ADR 0016). Parsing runs no step code, so this is cheap.
fn project_workspace(oaths: &[std::path::PathBuf], root: &Path) -> OathWorkspace {
    let docs: Vec<_> = oaths
        .iter()
        .filter_map(|path| {
            let source = std::fs::read_to_string(path).ok()?;
            let rel = path
                .strip_prefix(root)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            Some(parse(&rel, &source))
        })
        .collect();
    build_workspace(&docs)
}

/// The source of every oath this plan's steps were spliced in from (ADR 0016).
/// Their hashes go in the run record, so a consumer can tell a stale failure
/// from a live one.
fn referenced_sources(
    execution: &ExecutionPlan,
    workspace: &OathWorkspace,
) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    for example in &execution.examples {
        for step in &example.steps {
            if let Some(path) = &step.doc_path
                && let Some(doc) = workspace.docs.get(path)
            {
                out.insert(path.clone(), doc.source.clone());
            }
        }
    }
    out
}
