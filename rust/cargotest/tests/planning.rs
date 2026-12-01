//! Every example of an oath used to rebuild the registry and re-plan the whole
//! oath, so an oath cost its length times its number of examples (#130). A
//! test thread now plans each oath once and runs all its examples from that
//! plan.
//!
//! Its own test binary: `trials` reads `VARAR_UPDATE`, which adapter.rs's drift
//! test sets while it relies on no other thread reading the environment.

use std::any::Any;
use std::rc::Rc;
use std::sync::atomic::{AtomicUsize, Ordering};
use varar_cargotest::trials;
use varar_core::handler::Handler;
use varar_core::registry::{Registry, add_step, create_registry};
use varar_core::step_kind::StepKind;
use varar_core::value::Value;

static BUILDS: AtomicUsize = AtomicUsize::new(0);

fn counting_registry() -> Registry {
    BUILDS.fetch_add(1, Ordering::SeqCst);
    add_step(
        &create_registry(),
        "the answer is {int}",
        "s.rs",
        1,
        Handler::sync1(|_state, _expected| Ok(Some(Value::Int(42)))),
        Some(StepKind::Sensor),
    )
    .unwrap()
}

fn context(_file: &str) -> Rc<dyn Any> {
    Rc::new(Value::Null) as Rc<dyn Any>
}

#[test]
fn an_oath_is_planned_once_per_thread_not_once_per_example() {
    let root = std::env::temp_dir().join("varar-cargotest-planning");
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(
        root.join("varar.config.json"),
        r#"{"docs":{"include":["*.md"],"exclude":[]},"steps":[]}"#,
    )
    .unwrap();
    let examples: String = (1..=5)
        .map(|i| format!("## Example {i}\n\nthe answer is 42.\n\n"))
        .collect();
    std::fs::write(root.join("q.md"), format!("# Q\n\n{examples}")).unwrap();

    let trials = trials(&root, counting_registry, context);
    assert_eq!(trials.len(), 5, "{:?}", trials.iter().map(|t| t.name()).collect::<Vec<_>>());
    let args = libtest_mimic::Arguments {
        test_threads: Some(1),
        quiet: true,
        ..libtest_mimic::Arguments::default()
    };
    let conclusion = libtest_mimic::run(&args, trials);
    assert_eq!(conclusion.num_passed, 5);
    // Once to list the examples, once for the thread that ran all five.
    assert_eq!(BUILDS.load(Ordering::SeqCst), 2);
}
