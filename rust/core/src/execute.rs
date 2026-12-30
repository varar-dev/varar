//! The executor — port of `execute.ts` / `Execute.java`, on the full-replacement
//! state model. Handlers are invoked via boxed closures (no reflection); panics
//! are caught (the `AssertionError`/`Throwable` parity channel); `Future`
//! returns are driven by a small std `block_on`. State is a [`Value`], replaced
//! wholesale by each stimulus.

use crate::cell_diff::{CellMismatch, compare_row, compare_table};
use crate::comparator::{ImageReference, image_mismatch};
use crate::diagnostics::Diagnostic;
use crate::doc_string_diff::compare_doc_string;
use crate::error::{FailureLocation, HandlerError, StepError, StepFailure};
use crate::failure_anchor;
use crate::handler::{Handler, StepOutput, StepReturn};
use crate::offsets::utf16_len;
use crate::param_diff::compare_params_with_formats;
use crate::plan::{ExecutionPlan, PlannedExample, PlannedImage, PlannedStep};
use crate::release::{RunContext, drop_state, take_pending};
use crate::result::AnchorRange;
use crate::step_kind::StepKind;
use crate::value::{Opaque, Value};
use std::any::Any;
use std::cell::Cell;
use std::collections::HashMap;
use std::future::Future;
use std::panic::AssertUnwindSafe;
use std::pin::Pin;
use std::rc::Rc;
use std::sync::Once;
use std::task::{Context, Poll, Wake, Waker};

/// A step's outcome in the conformance trace.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepOutcome {
    Pass,
    Fail,
    Skipped,
}

impl StepOutcome {
    /// The wire string (`"pass"`/`"fail"`/`"skipped"`).
    pub fn as_str(self) -> &'static str {
        match self {
            StepOutcome::Pass => "pass",
            StepOutcome::Fail => "fail",
            StepOutcome::Skipped => "skipped",
        }
    }
}

/// One executed step's outcome. `example_index` is 0-based; `ordinal` is 1-based.
#[derive(Clone, Debug, PartialEq)]
pub struct StepObservation {
    pub example_index: usize,
    pub ordinal: usize,
    pub outcome: StepOutcome,
    pub error: Option<StepFailure>,
}

/// The ports [`collect_examples`]/[`execute_plan`] need. `create_context` maps a
/// step-file to its fresh initial state (`None` → a unit state per file);
/// `release_context` is its counterpart (`None` → [`drop_state`], i.e. Rust's
/// own `Drop`); `observer` is optional per-step instrumentation. The lifetime
/// lets the port closures borrow caller locals (e.g. a conformance observer's
/// accumulator).
pub struct ExecutePorts<'a> {
    pub reporter: Reporter<'a>,
    pub create_context: Option<ContextFactory<'a>>,
    pub release_context: Option<ContextReleaser<'a>>,
    pub observer: Option<Observer<'a>>,
    /// The group this run picked with `VARAR_GROUP` (ADR 0020), handed to
    /// every factory on its [`RunContext`]. `None` when it picked none.
    pub group: Option<String>,
    /// Turns an image's path from the workspace root into the path a
    /// comparator can open (ADR 0023). The core resolves nothing against a
    /// filesystem; a shell that knows where the project is does. `None` → a
    /// comparator gets the path as planned.
    pub resolve_image: Option<ImageResolver<'a>>,
}

/// Resolves an image's path from the workspace root to one that can be opened.
pub type ImageResolver<'a> = Box<dyn Fn(&str) -> String + 'a>;

/// Receives every diagnostic collected during planning.
pub type Reporter<'a> = Box<dyn Fn(&Diagnostic) + 'a>;
/// Maps a step-file to its fresh initial state, given the example's
/// [`RunContext`] — one per example run, shared by its step files, which is
/// also how a shell tells one example's run from another's. A factory that
/// panics fails the step that needed its state.
pub type ContextFactory<'a> = Box<dyn Fn(&str, &RunContext) -> Rc<dyn Any> + 'a>;
/// Releases what the state of a step file acquired (ADR 0021). Called once per
/// example for every step file whose factory was called — with `None` when that
/// factory panicked — after the last step, whatever happened, last created
/// first. `failure` is what failed the example (`None` when it passed), decided
/// before any release runs and already on the [`RunContext`]. Returns the
/// release errors, reported IN ADDITION to the example's own failure; a panic
/// is caught and reported the same way.
pub type ContextReleaser<'a> = Box<
    dyn Fn(&str, Option<Rc<dyn Any>>, Option<&StepFailure>, &RunContext) -> Vec<HandlerError> + 'a,
>;
/// Per-step instrumentation (conformance trace mode).
pub type Observer<'a> = Box<dyn Fn(StepObservation) + 'a>;

impl<'a> ExecutePorts<'a> {
    /// Ports with just a reporter (no context factory, no observer).
    pub fn new(reporter: Box<dyn Fn(&Diagnostic) + 'a>) -> ExecutePorts<'a> {
        ExecutePorts {
            reporter,
            group: None,
            create_context: None,
            release_context: None,
            observer: None,
            resolve_image: None,
        }
    }
}

impl ExecutePorts<'static> {
    /// Ports that discard diagnostics and observe nothing.
    pub fn silent() -> ExecutePorts<'static> {
        ExecutePorts::new(Box::new(|_| {}))
    }
}

/// One runnable example: its name and a callback that runs its steps.
pub struct QueuedExample<'a> {
    pub name: String,
    run: Box<dyn Fn() -> Result<(), StepFailure> + 'a>,
}

impl QueuedExample<'_> {
    /// Runs the example's steps, then releases its state. `Err` on the first
    /// failure, or when releasing failed (see [`StepFailure::release_failures`]).
    pub fn run(&self) -> Result<(), StepFailure> {
        (self.run)()
    }
}

/// Reports every diagnostic in `plan`, then returns one [`QueuedExample`] per
/// planned example, in document order (each `run` is lazy). Port of `collectExamples`.
pub fn collect_examples<'a>(
    plan: &'a ExecutionPlan,
    ports: &'a ExecutePorts<'a>,
) -> Vec<QueuedExample<'a>> {
    for d in &plan.diagnostics {
        (ports.reporter)(d);
    }
    plan.examples
        .iter()
        .enumerate()
        .map(|(i, ex)| QueuedExample {
            name: ex.name.clone(),
            run: Box::new(move || run_example(plan, ex, i, ports)),
        })
        .collect()
}

/// Runs every example in `plan`, in order, stopping at the first failure. Port
/// of `executePlan`.
pub fn execute_plan<'a>(
    plan: &'a ExecutionPlan,
    ports: &'a ExecutePorts<'a>,
) -> Result<(), StepFailure> {
    for q in collect_examples(plan, ports) {
        q.run()?;
    }
    Ok(())
}

// -----------------------------------------------------------------------------
// One example
// -----------------------------------------------------------------------------

fn run_example(
    plan: &ExecutionPlan,
    ex: &PlannedExample,
    example_index: usize,
    ports: &ExecutePorts,
) -> Result<(), StepFailure> {
    let path = &plan.doc.path;
    let steps = &ex.steps;

    // One run context per example run: what its factories receive, and where
    // the verdict is put before release (ADR 0021).
    let run = RunContext::in_group(ports.group.as_deref());
    // A release error recorded outside any example belongs to none.
    take_pending();
    let mut state_by_file: HashMap<String, Rc<dyn Any>> = HashMap::new();
    // The step files whose factory was called, in order — including one whose
    // factory panicked, which has no state to release.
    let mut created: Vec<String> = Vec::new();
    // The states a stimulus replaced, oldest first, per step file. They are
    // kept until the example ends: what only a replaced state held is released
    // with everything else, where its drop can see the verdict (ADR 0021).
    let mut replaced_by_file: HashMap<String, Vec<Rc<dyn Any>>> = HashMap::new();
    let mut release_errors: Vec<HandlerError> = Vec::new();
    let mut last_return: Option<Value> = None;
    let mut thrown: Option<StepFailure> = None;

    for (i, step) in steps.iter().enumerate() {
        let file = &step.step_def.expression_source_file;

        // A trailing data table / doc string is the last handler argument.
        let mut call_args = step.args.clone();
        if let Some(table) = &step.data_table {
            call_args.push(table_rows(table));
        } else if let Some(fence) = &step.doc_string {
            call_args.push(Value::from(fence.body.as_str()));
        }

        // The image block after the step (ADR 0023) is the handler's last
        // argument. A target that is no file in the project fails the step.
        let image = match &step.image {
            None => Ok(None),
            Some(planned) => image_reference(planned, ports.resolve_image.as_ref()).map(Some),
        };
        if let Ok(Some(reference)) = &image {
            call_args.push(Value::Opaque(Opaque::new(reference.clone())));
        }

        // A factory that panics fails the step that needed its state.
        let mut factory_error: Option<HandlerError> = None;
        if image.is_ok() && !created.contains(file) {
            created.push(file.clone());
            match catch_quietly(|| create_context(ports, file, &run)) {
                Ok(state) => {
                    state_by_file.insert(file.clone(), state);
                }
                Err(payload) => factory_error = Some(HandlerError::from_panic(payload)),
            }
        }
        let invoked = match (&image, factory_error, state_by_file.get(file)) {
            (Err(error), _, _) => Err(error.clone()),
            (Ok(_), None, Some(state)) => {
                invoke_resolve(&step.step_def.handler, state.clone(), call_args)
                    .map_err(StepError::Handler)
            }
            (Ok(_), Some(error), _) => Err(StepError::Handler(error)),
            // Unreachable: a factory that panicked failed its step, which ends
            // the example.
            (Ok(_), None, None) => {
                Err(StepError::Handler(HandlerError::new(format!("no state for step file {file}"))))
            }
        };
        let image = image.ok().flatten();

        let step_error: Option<StepError> = match invoked {
            Err(error) => Some(error),
            Ok(output) => {
                last_return = output.compared().cloned();
                match step.step_def.kind {
                    Some(StepKind::Stimulus) => {
                        // A stimulus's output IS the next state (full
                        // replacement). The facade yields `State`; the core's
                        // Value-state conveniences yield `Compared`, which for
                        // a stimulus means the same thing. Returning nothing
                        // (`Compared(None)`) leaves state unchanged — it is not
                        // the same as returning `Value::Null`.
                        let next: Option<Rc<dyn Any>> = match output {
                            StepOutput::State(next) => Some(next),
                            StepOutput::Compared(v) => v.map(|v| Rc::new(v) as Rc<dyn Any>),
                        };
                        if let Some(next) = next {
                            // The state it replaces is not dropped now, but
                            // when the example ends: what only it held must
                            // not be released mid-example, before the verdict.
                            if let Some(replaced) = state_by_file.insert(file.clone(), next) {
                                replaced_by_file
                                    .entry(file.clone())
                                    .or_default()
                                    .push(replaced);
                            }
                        }
                        None
                    }
                    Some(StepKind::Sensor) => {
                        // Header-bound rows are checked after the loop via row_checks.
                        if ex.row_checks.is_none() {
                            check_sensor_return(
                                step,
                                output.compared().cloned(),
                                image.as_ref(),
                                path,
                            )
                            .err()
                        } else {
                            None
                        }
                    }
                    None => Some(StepError::ReturnShape("unknown step kind: null".to_string())),
                }
            }
        };

        match step_error {
            None => observe(
                ports,
                StepObservation {
                    example_index,
                    ordinal: i + 1,
                    outcome: StepOutcome::Pass,
                    error: None,
                },
            ),
            Some(err) => {
                let failure = attach_location(err, step, path);
                observe(
                    ports,
                    StepObservation {
                        example_index,
                        ordinal: i + 1,
                        outcome: StepOutcome::Fail,
                        error: Some(failure.clone()),
                    },
                );
                thrown = Some(failure);
                break;
            }
        }
    }

    // Header-bound row checks (deferred to after the loop).
    if thrown.is_none() {
        if let Some(checks) = &ex.row_checks {
            if !checks.is_empty() {
                // A returned key that is no column, or a row object with no
                // column at all, is a shape error (#114).
                let compared: Result<Vec<CellMismatch>, StepError> =
                    compare_row(last_return.as_ref(), checks);
                // Like a slotted sensor, a header-bound row step must answer the
                // row it is bound to: no return means nothing was compared.
                let error = match compared {
                    _ if last_return.is_none() => Some(StepError::ReturnShape(
                        "a header-bound row step must return a row object with one value per bound cell, got nothing".to_string(),
                    )),
                    Err(e) => Some(e),
                    Ok(bad) if !bad.is_empty() => Some(StepError::CellMismatch(bad)),
                    Ok(_) => None,
                };
                if let Some(err) = error {
                    let last_step = steps.last().unwrap();
                    let failure = attach_location(err, last_step, path);
                    observe(
                        ports,
                        StepObservation {
                            example_index,
                            ordinal: steps.len(),
                            outcome: StepOutcome::Fail,
                            error: Some(failure.clone()),
                        },
                    );
                    thrown = Some(failure);
                }
            }
        }
    }

    // The example's verdict, decided before release: what it will report.
    let failure = verdict(ex, thrown, path);

    // Release every state that was created, last first (ADR 0021): per step
    // file its last state, then the ones a stimulus replaced, newest first.
    // One release that fails does not stop the others.
    run.set_failure(failure.clone());
    for file in created.iter().rev() {
        let state = state_by_file.remove(file);
        let errors = match &ports.release_context {
            Some(release) => match catch_quietly(|| release(file, state, failure.as_ref(), &run)) {
                Ok(errors) => errors,
                Err(payload) => vec![HandlerError::from_panic(payload)],
            },
            None => drop_state(state),
        };
        release_errors.extend(errors);
        for replaced in replaced_by_file
            .remove(file)
            .unwrap_or_default()
            .into_iter()
            .rev()
        {
            release_errors.extend(drop_state(Some(replaced)));
        }
    }
    // Recorded while a factory's panic unwound what it had acquired.
    release_errors.extend(take_pending());

    match failure {
        Some(mut failure) => {
            failure.release_failures = release_errors;
            Err(failure)
        }
        None if release_errors.is_empty() => Ok(()),
        None => Err(StepFailure {
            error: StepError::Release,
            location: None,
            release_failures: release_errors,
        }),
    }
}

/// What failed the example, with the error-fence inversion applied: `None` when
/// it passed — also when an `error`-fenced example failed as expected.
fn verdict(ex: &PlannedExample, thrown: Option<StepFailure>, path: &str) -> Option<StepFailure> {
    if ex.expected_outcome.as_deref() != Some("fail") {
        return thrown;
    }
    match thrown {
        None => Some(match ex.steps.last() {
            Some(last) => attach_location(StepError::UnexpectedPass, last, path),
            None => StepFailure::bare(StepError::UnexpectedPass),
        }),
        Some(failure) => match &ex.expected_error_message {
            Some(expected) if !failure.error.message().contains(expected) => Some(failure),
            _ => None,
        },
    }
}

fn create_context(ports: &ExecutePorts, file: &str, run: &RunContext) -> Rc<dyn Any> {
    match &ports.create_context {
        Some(cc) => cc(file, run),
        None => Rc::new(()) as Rc<dyn Any>,
    }
}

fn observe(ports: &ExecutePorts, observation: StepObservation) {
    if let Some(observer) = &ports.observer {
        observer(observation);
    }
}

fn table_rows(table: &crate::ast::Table) -> Value {
    let row =
        |cells: &[String]| Value::List(cells.iter().map(|c| Value::from(c.as_str())).collect());
    let mut rows = vec![row(&table.header.cells)];
    for r in &table.rows {
        rows.push(row(&r.cells));
    }
    Value::List(rows)
}

fn attach_location(error: StepError, step: &PlannedStep, oath_path: &str) -> StepFailure {
    let anchor = failure_anchor::anchor(&error, step.match_span);
    let label = truncate_label(&step.text);
    StepFailure {
        error,
        release_failures: Vec::new(),
        // A step a reference block spliced in (ADR 0016) has spans in the
        // document it was WRITTEN in, so the location must name that file —
        // otherwise a renderer points at the running oath's line N, which is
        // some other sentence entirely.
        location: Some(FailureLocation {
            label,
            path: step
                .doc_path
                .clone()
                .unwrap_or_else(|| oath_path.to_string()),
            line: anchor.start_line,
            anchor: AnchorRange {
                from: anchor.start_offset,
                to: anchor.end_offset,
            },
        }),
    }
}

fn truncate_label(text: &str) -> String {
    if utf16_len(text) > 60 {
        let truncated: String = text.chars().take(60).collect();
        format!("{truncated}…")
    } else {
        text.to_string()
    }
}

// -----------------------------------------------------------------------------
// Sensor return comparison
// -----------------------------------------------------------------------------

fn check_sensor_return(
    step: &PlannedStep,
    returned: Option<Value>,
    image: Option<&ImageReference>,
    oath_path: &str,
) -> Result<(), StepError> {
    let extra_count =
        usize::from(step.data_table.is_some() || step.doc_string.is_some() || image.is_some());
    let slot_count = step.args.len() + extra_count;
    // With one or more slots the return is REQUIRED: returning nothing used to
    // skip the comparison silently, so a typo turned an assertion into a no-op.
    let returned = match returned {
        // Nothing to compare against: returning nothing is the pass.
        None if slot_count == 0 => return Ok(()),
        None => {
            return Err(StepError::ReturnShape(format!(
                "a sensor with {slot_count} slot(s) must return one value per slot, got nothing"
            )));
        }
        Some(v) => v,
    };
    if slot_count == 0 {
        return Err(StepError::ReturnShape(
            "this sensor has no parameters, data table or doc string — nothing to compare a return value against \
             (throw to fail, return nothing to pass)"
                .to_string(),
        ));
    }
    let slots: Vec<Value> = if slot_count == 1 {
        // The return IS the single slot's value, never read as a positional list.
        vec![returned]
    } else {
        match returned {
            Value::List(list) => {
                if list.len() != slot_count {
                    return Err(StepError::ReturnShape(format!(
                        "sensor return must have {} element(s), got {}",
                        slot_count,
                        list.len()
                    )));
                }
                list
            }
            other => {
                return Err(StepError::ReturnShape(format!(
                    "a sensor with {} slots must return a List of {} values, got {}",
                    slot_count,
                    slot_count,
                    other.type_name()
                )));
            }
        }
    };

    let arg_count = step.args.len();
    if arg_count > 0 {
        // param_texts were sliced at plan time from the document the step was
        // written in — which, for a step spliced in by a reference block, is
        // not plan.doc.
        let bad = compare_params_with_formats(
            &slots[0..arg_count],
            &step.args,
            &step.param_spans,
            &step.param_texts,
            Some(&step.formats),
        );
        if !bad.is_empty() {
            return Err(StepError::CellMismatch(bad));
        }
    }

    if let Some(table) = &step.data_table {
        let bad = compare_table(Some(&slots[arg_count]), table)?;
        if !bad.is_empty() {
            return Err(StepError::CellMismatch(bad));
        }
    } else if let Some(fence) = &step.doc_string {
        if let Some(diff) =
            compare_doc_string(Some(&slots[arg_count]), &fence.body, fence.body_span)?
        {
            return Err(StepError::CellMismatch(vec![diff]));
        }
    } else if let (Some(image), Some(planned)) = (image, &step.image) {
        return compare_image(&slots[arg_count], image, planned, oath_path);
    }
    Ok(())
}

/// Hands the image the oath points at, and what the sensor returned for it, to
/// the project's comparator. Varar compares no images itself. A comparator
/// that returns an error, or panics, fails the step as a handler does.
fn compare_image(
    returned: &Value,
    image: &ImageReference,
    planned: &PlannedImage,
    oath_path: &str,
) -> Result<(), StepError> {
    let Some(comparator) = &planned.comparator else {
        return Err(StepError::Comparator(format!(
            "no comparator is registered for {} ({}): Varar compares no images itself, \
             so the project registers one",
            image.media_type, image.target
        )));
    };
    // The sensor's return, untouched: a Rust value the facade wrapped, or the
    // `Value` a raw handler returned.
    let value: &dyn Any = match returned {
        Value::Opaque(opaque) => opaque.as_any(),
        other => other,
    };
    let answer = match catch_quietly(|| (comparator.compare)(image, value)) {
        Ok(answer) => answer.map_err(StepError::Handler)?,
        Err(payload) => return Err(StepError::Handler(HandlerError::from_panic(payload))),
    };
    match answer {
        None => Ok(()),
        Some(mismatch) => Err(StepError::CellMismatch(vec![image_mismatch(
            mismatch,
            image,
            planned.path.as_deref().unwrap_or_default(),
            planned.span,
            oath_path,
        )])),
    }
}

/// The image as a comparator (or a stimulus) gets it. An image block's target
/// is a file beside varar.config.json or below it, with an extension that says
/// what it is; anything else fails the step.
fn image_reference(
    image: &PlannedImage,
    resolve: Option<&ImageResolver>,
) -> Result<ImageReference, StepError> {
    let Some(path) = &image.path else {
        let name = match image.target.rsplit('/').next() {
            Some(name) if !name.is_empty() => name,
            _ => "welcome.png",
        };
        return Err(StepError::Comparator(format!(
            "{} is not a file beside the oath: an image block's target must be \
             a relative path, such as ./images/{name}",
            image.target
        )));
    };
    if path == ".." || path.starts_with("../") {
        return Err(StepError::Comparator(format!(
            "{} is outside the project: an image block's target must be a file \
             beside varar.config.json or below it",
            image.target
        )));
    }
    let Some(media_type) = &image.media_type else {
        return Err(StepError::Comparator(format!(
            "cannot tell the media type of {} from its extension",
            image.target
        )));
    };
    Ok(ImageReference {
        target: image.target.clone(),
        path: match resolve {
            Some(resolve) => resolve(path),
            None => path.clone(),
        },
        media_type: media_type.clone(),
        alt: image.alt.clone(),
        title: image.title.clone(),
    })
}

// -----------------------------------------------------------------------------
// Handler invocation (panic-catching + async resolution)
// -----------------------------------------------------------------------------

thread_local! {
    static SUPPRESS_PANIC: Cell<bool> = const { Cell::new(false) };
}

static HOOK: Once = Once::new();

/// Installs a panic hook (once) that suppresses the default stderr print for
/// panics the executor deliberately catches (a handler's assertion-style
/// failure), while leaving genuine test panics untouched on other threads.
///
/// DECLARED EXCEPTION to the "no globals in the core" rule (see `lib.rs`):
/// `catch_unwind` is the executor's assertion channel — the AssertionError
/// parity with Java — and the process-wide hook is the only way Rust offers to
/// keep a *caught* panic from spewing to stderr. It is `Once`-guarded, chains
/// the previous hook, and gates on a thread-local so it is inert outside
/// [`invoke_resolve`]; observable behaviour is otherwise unchanged.
fn install_hook() {
    HOOK.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if SUPPRESS_PANIC.with(Cell::get) {
                return;
            }
            previous(info);
        }));
    });
}

/// Invokes the handler and resolves any `Future`, catching a panic (the
/// assertion-style failure channel) into a [`HandlerError`].
fn invoke_resolve(
    handler: &Handler,
    state: Rc<dyn Any>,
    args: Vec<Value>,
) -> Result<StepOutput, HandlerError> {
    let caught = catch_quietly(|| match handler.call(state, args) {
        StepReturn::Ready(r) => r,
        StepReturn::Pending(fut) => block_on(fut),
    });
    match caught {
        Ok(r) => r,
        Err(payload) => Err(HandlerError::from_panic(payload)),
    }
}

/// Runs `f`, catching a panic without the default stderr print — for the
/// panics the executor deliberately turns into failures: a handler's, a state
/// factory's, and a state's `drop` (ADR 0021).
pub(crate) fn catch_quietly<R>(f: impl FnOnce() -> R) -> std::thread::Result<R> {
    install_hook();
    SUPPRESS_PANIC.with(|s| {
        let outer = s.replace(true);
        let r = std::panic::catch_unwind(AssertUnwindSafe(f));
        s.set(outer);
        r
    })
}

/// A minimal `block_on`: polls the future, parking the thread until its waker
/// unparks it. No dependencies, no unsafe.
fn block_on<T>(mut fut: Pin<Box<dyn Future<Output = T>>>) -> T {
    struct ThreadWaker(std::thread::Thread);
    impl Wake for ThreadWaker {
        fn wake(self: std::sync::Arc<Self>) {
            self.0.unpark();
        }
        fn wake_by_ref(self: &std::sync::Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Waker::from(std::sync::Arc::new(ThreadWaker(std::thread::current())));
    let mut cx = Context::from_waker(&waker);
    loop {
        match fut.as_mut().poll(&mut cx) {
            Poll::Ready(v) => return v,
            Poll::Pending => std::thread::park(),
        }
    }
}
