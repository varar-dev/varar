//! What a step author writes to release what a state acquired (ADR 0021): the
//! state, or a field of it, implements `Drop`, and its factory may keep the
//! example's `RunContext` to see in `drop` whether the example failed. Rust
//! sibling of `run-context.test.ts`.

use std::any::Any;
use std::cell::{Cell, RefCell};
use std::rc::Rc;

use varar::{HandlerError, Registry, RunContext, Steps, fail_release};
use varar_core::error::{StepError, StepFailure};
use varar_core::execute::{ExecutePorts, collect_examples};
use varar_core::parse::parse;
use varar_core::plan::plan;
use varar_core::reference::empty_workspace;

type Log = Rc<RefCell<Vec<String>>>;

/// A resource a state holds: logs its release, seeing the example's failure,
/// and fails it when jammed.
struct Server {
    name: &'static str,
    log: Log,
    run: RunContext,
    jammed: Cell<bool>,
}

impl Drop for Server {
    fn drop(&mut self) {
        let line = match self.run.failure_message() {
            Some(seen) => format!("stop {}, seeing: {seen}", self.name),
            None => format!("stop {}", self.name),
        };
        self.log.borrow_mut().push(line);
        if self.jammed.get() {
            fail_release(format!("{} did not stop", self.name));
        }
    }
}

/// Shared through `Rc`, so the copy each step receives, and each state a
/// stimulus returns, holds the same servers: they stop once, at the end.
#[derive(Clone)]
struct Ctx {
    // Declared in reverse order of acquisition, so released in reverse.
    web: Rc<Server>,
    db: Rc<Server>,
    visits: i64,
}

fn registry() -> Registry {
    let mut s = Steps::<Ctx>::new();
    s.stimulus("I visit", |ctx: Ctx| {
        Ok(Ctx {
            visits: ctx.visits + 1,
            ..ctx
        })
    });
    s.stimulus("the database jams", |ctx: Ctx| {
        ctx.db.jammed.set(true);
        Ok(ctx)
    });
    s.stimulus("everything jams", |ctx: Ctx| {
        ctx.db.jammed.set(true);
        ctx.web.jammed.set(true);
        Ok(ctx)
    });
    s.sensor("I have visited {int} time(s)", |ctx: Ctx, _n: i64| Ok(ctx.visits));
    s.stimulus("it breaks", |_ctx: Ctx| -> Result<Ctx, HandlerError> { panic!("it broke") });
    s.into_registry()
}

fn run(source: &str) -> (Result<(), StepFailure>, Vec<String>) {
    let log: Log = Rc::new(RefCell::new(Vec::new()));
    let registry = registry();
    let p = plan(&parse("x.md", source), &registry, &empty_workspace());
    let factory_log = log.clone();
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: None,
        // What the author writes as `fn state(run: &RunContext) -> Ctx`.
        create_context: Some(Box::new(move |_: &str, run: &RunContext| {
            let server = |name| {
                factory_log.borrow_mut().push(format!("start {name}"));
                Rc::new(Server {
                    name,
                    log: factory_log.clone(),
                    run: run.clone(),
                    jammed: Cell::new(false),
                })
            };
            let db = server("db");
            let web = server("web");
            Rc::new(Ctx { web, db, visits: 0 }) as Rc<dyn Any>
        })),
        release_context: None,
        observer: None,
        resolve_image: None,
    };
    let result = collect_examples(&p, &ports)[0].run();
    let log = log.take();
    (result, log)
}

#[test]
fn a_passing_example_drops_its_last_state_once_releasing_in_reverse() {
    let (result, log) = run("# X\n\nI visit. I visit. I have visited 2 times.\n");
    assert!(result.is_ok());
    assert_eq!(log, vec!["start db", "start web", "stop web", "stop db"]);
}

#[test]
fn a_release_sees_a_sensor_mismatch_that_the_resource_itself_never_could() {
    let (result, log) = run("# X\n\nI visit. I have visited 3 times.\n");
    let failure = result.unwrap_err();
    assert!(matches!(failure.error, StepError::CellMismatch(_)));
    assert_eq!(log[2], format!("stop web, seeing: {}", failure.error.message()));
}

#[test]
fn a_panicking_step_still_releases_and_the_release_sees_the_panic() {
    let (result, log) = run("# X\n\nit breaks.\n");
    assert_eq!(result.unwrap_err().error.message(), "it broke");
    assert_eq!(
        log,
        vec![
            "start db",
            "start web",
            "stop web, seeing: it broke",
            "stop db, seeing: it broke"
        ]
    );
}

#[test]
fn a_panic_in_drop_fails_a_passing_example() {
    let (result, log) = run("# X\n\nthe database jams.\n");
    let failure = result.unwrap_err();
    assert!(failure.is_release_only());
    assert_eq!(failure.release_failures, vec![HandlerError::new("db did not stop")]);
    assert_eq!(log, vec!["start db", "start web", "stop web", "stop db"]);
}

#[test]
fn every_failing_drop_in_one_state_is_reported_in_the_order_it_happened() {
    let (result, log) = run("# X\n\neverything jams.\n");
    let failure = result.unwrap_err();
    assert_eq!(
        failure.release_failures,
        vec![
            HandlerError::new("web did not stop"),
            HandlerError::new("db did not stop")
        ]
    );
    assert_eq!(log, vec!["start db", "start web", "stop web", "stop db"]);
}

#[test]
fn a_release_error_is_reported_beside_the_examples_own_failure() {
    let (result, _) = run("# X\n\nthe database jams. it breaks.\n");
    let failure = result.unwrap_err();
    assert_eq!(failure.error.message(), "it broke");
    assert_eq!(failure.release_failures, vec![HandlerError::new("db did not stop")]);
}

/// The group a run picked with `VARAR_GROUP` (ADR 0020), as a factory sees it
/// on its run context — `None` when no group was picked.
fn group_seen(group: Option<&str>) -> Option<String> {
    let seen: Rc<RefCell<Option<String>>> = Rc::new(RefCell::new(None));
    let registry = registry();
    let p = plan(&parse("x.md", "# X\n\nI visit.\n"), &registry, &empty_workspace());
    let factory_seen = seen.clone();
    let ports = ExecutePorts {
        reporter: Box::new(|_| {}),
        group: group.map(str::to_string),
        create_context: Some(Box::new(move |_: &str, run: &RunContext| {
            *factory_seen.borrow_mut() = run.group().map(str::to_string);
            let log: Log = Rc::new(RefCell::new(Vec::new()));
            let server = |name| {
                Rc::new(Server {
                    name,
                    log: log.clone(),
                    run: run.clone(),
                    jammed: Cell::new(false),
                })
            };
            Rc::new(Ctx {
                web: server("web"),
                db: server("db"),
                visits: 0,
            }) as Rc<dyn Any>
        })),
        release_context: None,
        observer: None,
        resolve_image: None,
    };
    collect_examples(&p, &ports)[0].run().unwrap();
    seen.take()
}

#[test]
fn the_run_context_carries_the_picked_group_and_none_when_no_group_was_picked() {
    assert_eq!(group_seen(Some("browser")), Some("browser".to_string()));
    assert_eq!(group_seen(None), None);
    assert_eq!(RunContext::in_group(Some("browser")).group(), Some("browser"));
    assert_eq!(RunContext::new().group(), None);
}
