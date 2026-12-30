//! ADR 0021: the executor releases every state it created, once per example,
//! after the last step, whatever happened, step files last created first.
//! Port of `execute-release.test.ts`.

use std::any::Any;
use std::cell::RefCell;
use std::rc::Rc;
use varar_core::error::{HandlerError, StepError, StepFailure};
use varar_core::execute::{ExecutePorts, collect_examples};
use varar_core::handler::{Handler, StepOutput};
use varar_core::parse::parse;
use varar_core::plan::plan;
use varar_core::reference::empty_workspace;
use varar_core::registry::{Registry, add_step, create_registry};
use varar_core::release::{RunContext, drop_state, fail_release};
use varar_core::step_kind::StepKind;

/// One release call: the step file, the state it was given (as a string, or
/// `None` when its factory panicked), and the failure it saw.
#[derive(Debug, PartialEq)]
struct Call {
    file: String,
    state: Option<String>,
    failure: Option<String>,
}

fn stimulus(r: &Registry, expression: &str, file: &str, handler: Handler) -> Registry {
    add_step(r, expression, file, 1, handler, Some(StepKind::Stimulus)).unwrap()
}

fn noop() -> Handler {
    Handler::new(|_, _| Ok(StepOutput::Compared(None)))
}

fn failing(message: &'static str) -> Handler {
    Handler::new(move |_, _| Err(HandlerError::new(message)))
}

fn state_of(state: &Rc<dyn Any>) -> String {
    state
        .downcast_ref::<String>()
        .cloned()
        .unwrap_or_else(|| "?".to_string())
}

/// A factory that names the state after its file, and a release port that
/// records every call and fails the files `errors` names.
fn run_one(
    source: &str,
    registry: &Registry,
    errors: &[(&str, &str)],
    factory_panics: bool,
) -> (Result<(), StepFailure>, Vec<Call>) {
    let p = plan(&parse("x.md", source), registry, &empty_workspace());
    let calls: Rc<RefCell<Vec<Call>>> = Rc::new(RefCell::new(Vec::new()));
    let recorder = calls.clone();
    let errors: Vec<(String, String)> = errors
        .iter()
        .map(|(f, e)| (f.to_string(), e.to_string()))
        .collect();
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        create_context: Some(Box::new(move |file: &str, _run: &RunContext| {
            if factory_panics {
                panic!("factory failed");
            }
            Rc::new(file.to_string()) as Rc<dyn Any>
        })),
        release_context: Some(Box::new(move |file, state, failure, run| {
            assert_eq!(failure.cloned(), run.failure(), "the run context carries the failure");
            recorder.borrow_mut().push(Call {
                file: file.to_string(),
                state: state.as_ref().map(state_of),
                failure: failure.map(|f| f.error.message()),
            });
            errors
                .iter()
                .filter(|(f, _)| f == file)
                .map(|(_, e)| HandlerError::new(e.clone()))
                .collect()
        })),
        observer: None,
        resolve_image: None,
    };
    let result = collect_examples(&p, &ports)[0].run();
    let calls = calls.take();
    (result, calls)
}

fn call(file: &str, state: Option<&str>, failure: Option<&str>) -> Call {
    Call {
        file: file.to_string(),
        state: state.map(str::to_string),
        failure: failure.map(str::to_string),
    }
}

#[test]
fn a_passing_example_releases_each_created_state_last_created_first_with_no_failure() {
    let r = stimulus(&create_registry(), "a", "a.rs", noop());
    let r = stimulus(&r, "b", "b.rs", noop());
    let (result, calls) = run_one("# X\n\na. b.\n", &r, &[], false);
    assert!(result.is_ok());
    assert_eq!(
        calls,
        vec![
            call("b.rs", Some("b.rs"), None),
            call("a.rs", Some("a.rs"), None)
        ]
    );
}

#[test]
fn a_step_file_whose_steps_did_not_run_is_never_created_so_never_released() {
    let r = stimulus(&create_registry(), "a", "a.rs", failing("boom"));
    let r = stimulus(&r, "b", "b.rs", noop());
    let (_, calls) = run_one("# X\n\na. b.\n", &r, &[], false);
    assert_eq!(calls, vec![call("a.rs", Some("a.rs"), Some("boom"))]);
}

#[test]
fn release_sees_the_failure_and_receives_the_state_the_last_stimulus_returned() {
    let r = stimulus(
        &create_registry(),
        "replace",
        "a.rs",
        Handler::new(|_, _| Ok(StepOutput::State(Rc::new("replaced".to_string())))),
    );
    let r = stimulus(&r, "fail", "a.rs", failing("boom"));
    let (result, calls) = run_one("# X\n\nreplace. fail.\n", &r, &[], false);
    assert_eq!(result.unwrap_err().error.message(), "boom");
    assert_eq!(calls, vec![call("a.rs", Some("replaced"), Some("boom"))]);
}

#[test]
fn a_factory_that_panics_fails_its_step_and_its_step_file_is_still_released() {
    let r = stimulus(&create_registry(), "a", "a.rs", noop());
    let (result, calls) = run_one("# X\n\na.\n", &r, &[], true);
    let failure = result.unwrap_err();
    assert_eq!(failure.error.message(), "factory failed");
    assert!(failure.location.is_some(), "it fails the step that needed the state");
    assert_eq!(calls, vec![call("a.rs", None, Some("factory failed"))]);
}

#[test]
fn an_example_whose_expected_failure_happened_passed_so_release_sees_no_failure() {
    let r = stimulus(&create_registry(), "fail", "a.rs", failing("boom"));
    let (result, calls) = run_one("# X\n\nfail.\n\n```error\nboom\n```\n", &r, &[], false);
    assert!(result.is_ok());
    assert_eq!(calls, vec![call("a.rs", Some("a.rs"), None)]);
}

#[test]
fn a_release_error_fails_a_passing_example_holding_every_error() {
    let r = stimulus(&create_registry(), "a", "a.rs", noop());
    let r = stimulus(&r, "b", "b.rs", noop());
    let (result, _) =
        run_one("# X\n\na. b.\n", &r, &[("a.rs", "a jammed"), ("b.rs", "b jammed")], false);
    let failure = result.unwrap_err();
    assert!(failure.is_release_only());
    assert_eq!(failure.error, StepError::Release);
    assert_eq!(failure.location, None);
    assert_eq!(
        failure.release_failures,
        vec![HandlerError::new("b jammed"), HandlerError::new("a jammed")]
    );
}

#[test]
fn a_release_error_rides_beside_a_failed_examples_own_failure_never_replacing_it() {
    let r = stimulus(&create_registry(), "fail", "a.rs", failing("boom"));
    let (result, _) = run_one("# X\n\nfail.\n", &r, &[("a.rs", "jammed")], false);
    let failure = result.unwrap_err();
    assert_eq!(failure.error.message(), "boom");
    assert_eq!(failure.release_failures, vec![HandlerError::new("jammed")]);
}

// -----------------------------------------------------------------------------
// The default release: Rust's own Drop
// -----------------------------------------------------------------------------

/// Logs its drop, and fails it when jammed.
struct Resource {
    name: &'static str,
    log: Rc<RefCell<Vec<String>>>,
    jammed: bool,
    run: Option<RunContext>,
}

impl Drop for Resource {
    fn drop(&mut self) {
        let seen = self.run.as_ref().and_then(RunContext::failure_message);
        self.log.borrow_mut().push(match seen {
            Some(seen) => format!("drop {}, seeing: {seen}", self.name),
            None => format!("drop {}", self.name),
        });
        if self.jammed {
            fail_release(format!("{} jammed", self.name));
        }
    }
}

/// Two resources in one state. Fields drop in declaration order.
struct Pair {
    _first: Resource,
    _second: Resource,
}

#[test]
fn drop_state_drops_the_state_and_returns_its_panic_as_a_release_error() {
    let log = Rc::new(RefCell::new(Vec::new()));
    let state = Rc::new(Resource {
        name: "door",
        log: log.clone(),
        jammed: true,
        run: None,
    }) as Rc<dyn Any>;
    assert_eq!(drop_state(Some(state)), vec![HandlerError::new("door jammed")]);
    assert_eq!(*log.borrow(), vec!["drop door"]);
}

#[test]
fn two_failing_drops_in_one_state_are_both_reported_in_order_without_aborting() {
    let log = Rc::new(RefCell::new(Vec::new()));
    let resource = |name, jammed| Resource {
        name,
        log: log.clone(),
        jammed,
        run: None,
    };
    let state = Rc::new(Pair {
        _first: resource("window", true),
        _second: resource("door", true),
    }) as Rc<dyn Any>;
    assert_eq!(
        drop_state(Some(state)),
        vec![
            HandlerError::new("window jammed"),
            HandlerError::new("door jammed")
        ]
    );
    assert_eq!(*log.borrow(), vec!["drop window", "drop door"]);
}

#[test]
fn without_a_release_port_each_state_is_dropped_last_created_first_seeing_the_failure() {
    let log: Rc<RefCell<Vec<String>>> = Rc::new(RefCell::new(Vec::new()));
    let r = stimulus(&create_registry(), "a", "a.rs", noop());
    let r = stimulus(&r, "b", "b.rs", noop());
    let r = stimulus(&r, "fail", "b.rs", failing("boom"));
    let p = plan(&parse("x.md", "# X\n\na. b. fail.\n"), &r, &empty_workspace());
    let factory_log = log.clone();
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        create_context: Some(Box::new(move |file: &str, run: &RunContext| {
            let name = if file == "a.rs" { "a" } else { "b" };
            Rc::new(Resource {
                name,
                log: factory_log.clone(),
                jammed: name == "a",
                run: Some(run.clone()),
            }) as Rc<dyn Any>
        })),
        release_context: None,
        observer: None,
        resolve_image: None,
    };
    let failure = collect_examples(&p, &ports)[0].run().unwrap_err();
    assert_eq!(*log.borrow(), vec!["drop b, seeing: boom", "drop a, seeing: boom"]);
    assert_eq!(failure.error.message(), "boom");
    assert_eq!(failure.release_failures, vec![HandlerError::new("a jammed")]);
}

#[test]
fn a_state_a_stimulus_replaced_is_dropped_when_the_example_ends_seeing_the_failure() {
    let log: Rc<RefCell<Vec<String>>> = Rc::new(RefCell::new(Vec::new()));
    let resource = |name, log: &Rc<RefCell<Vec<String>>>, run: &RunContext| {
        Rc::new(Resource {
            name,
            log: log.clone(),
            jammed: name == "first",
            run: Some(run.clone()),
        }) as Rc<dyn Any>
    };
    // Each replacement is a new resource, sharing nothing with the one before.
    let runs: Rc<RefCell<Vec<RunContext>>> = Rc::new(RefCell::new(Vec::new()));
    let replace = |name: &'static str| {
        let (log, runs) = (log.clone(), runs.clone());
        Handler::new(move |_, _| {
            log.borrow_mut().push(format!("replace with {name}"));
            Ok(StepOutput::State(resource(name, &log, &runs.borrow()[0])))
        })
    };
    let r = stimulus(&create_registry(), "second", "a.rs", replace("second"));
    let r = stimulus(&r, "third", "a.rs", replace("third"));
    let r = stimulus(&r, "fail", "a.rs", failing("boom"));
    let p = plan(&parse("x.md", "# X\n\nsecond. third. fail.\n"), &r, &empty_workspace());
    let (factory_log, factory_runs) = (log.clone(), runs.clone());
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        create_context: Some(Box::new(move |_: &str, run: &RunContext| {
            factory_runs.borrow_mut().push(run.clone());
            resource("first", &factory_log, run)
        })),
        release_context: None,
        observer: None,
        resolve_image: None,
    };
    let failure = collect_examples(&p, &ports)[0].run().unwrap_err();
    // Nothing is dropped while the example runs; then the last state, and the
    // replaced ones newest first — each seeing what failed the example.
    assert_eq!(
        *log.borrow(),
        vec![
            "replace with second",
            "replace with third",
            "drop third, seeing: boom",
            "drop second, seeing: boom",
            "drop first, seeing: boom",
        ]
    );
    assert_eq!(failure.error.message(), "boom");
    assert_eq!(failure.release_failures, vec![HandlerError::new("first jammed")]);
}

#[test]
fn the_run_context_has_no_failure_while_the_example_runs() {
    let seen: Rc<RefCell<Vec<Option<String>>>> = Rc::new(RefCell::new(Vec::new()));
    let runs: Rc<RefCell<Vec<RunContext>>> = Rc::new(RefCell::new(Vec::new()));
    let r = stimulus(&create_registry(), "look", "a.rs", noop());
    let r = stimulus(&r, "fail", "a.rs", failing("boom"));
    let p = plan(&parse("x.md", "# X\n\nlook. fail.\n"), &r, &empty_workspace());
    let (factory_runs, factory_seen) = (runs.clone(), seen.clone());
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        create_context: Some(Box::new(move |_: &str, run: &RunContext| {
            factory_seen.borrow_mut().push(run.failure_message());
            factory_runs.borrow_mut().push(run.clone());
            Rc::new(()) as Rc<dyn Any>
        })),
        release_context: None,
        observer: None,
        resolve_image: None,
    };
    assert!(collect_examples(&p, &ports)[0].run().is_err());
    assert_eq!(*seen.borrow(), vec![None]);
    assert_eq!(runs.borrow()[0].failure_message().as_deref(), Some("boom"));
}
