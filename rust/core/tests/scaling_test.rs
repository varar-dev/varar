//! Parsing and planning an oath must cost time proportional to its length.
//! Taking each span by walking the source from its first character made both
//! quadratic, and nothing noticed until a 107-oath suite spent minutes loading
//! (varar-dev/varar#130). Translated from
//! typescript/packages/core/tests/scaling.test.ts.
//!
//! The check never reads a number of milliseconds. It gives the same amount of
//! text to both sides — one long oath, and the same number of lines as many
//! short ones — and compares the CPU time each takes. Linear work costs the two
//! about the same; quadratic work costs the long oath COPIES times more. Both
//! sides run for about as long and allocate about as much, and they are
//! measured in turns, so a busy machine and the scheduler weigh on both alike;
//! the CPU time of this test's own thread leaves out the time spent waiting for
//! a core and the tests running beside it. The bound sits between 1× and
//! COPIES× with a factor of three or more to spare on either side.

use varar_core::handler::Handler;
use varar_core::parse::parse;
use varar_core::plan::plan;
use varar_core::reference::empty_workspace;
use varar_core::registry::{Registry, add_step, create_registry};

const SHORT_LINES: usize = 100;
const COPIES: usize = 16;
const BOUND: f64 = 5.0;
const ROUNDS: usize = 5;

fn oath(lines: usize) -> String {
    let mut out = vec!["# Rules".to_string(), String::new()];
    for i in 0..lines {
        if i % 20 == 0 {
            out.extend([String::new(), format!("## Rule {i}"), String::new()]);
        }
        if i % 4 == 3 {
            out.extend([
                String::new(),
                "| role | page | ok |".to_string(),
                "|---|---|---|".to_string(),
                format!("| r{i} | p{i} | yes |"),
                String::new(),
            ]);
        } else {
            // Astral characters keep the UTF-16 bookkeeping on its slow path.
            out.push(format!(
                "- A user with role r{i} opens the page p{i}. Then the title is visible 😀."
            ));
        }
    }
    out.join("\n") + "\n"
}

/// CPU seconds this thread has used so far.
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn thread_cpu_seconds() -> f64 {
    #[repr(C)]
    struct Timespec {
        tv_sec: i64,
        tv_nsec: i64,
    }
    unsafe extern "C" {
        fn clock_gettime(clock: i32, now: *mut Timespec) -> i32;
    }
    #[cfg(target_os = "linux")]
    const CLOCK_THREAD_CPUTIME_ID: i32 = 3;
    #[cfg(target_os = "macos")]
    const CLOCK_THREAD_CPUTIME_ID: i32 = 16;
    let mut now = Timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: `now` is a valid, exclusively borrowed `struct timespec` for the
    // duration of the call (both platforms are 64-bit: two 64-bit fields).
    let status = unsafe { clock_gettime(CLOCK_THREAD_CPUTIME_ID, &mut now) };
    assert_eq!(0, status, "clock_gettime failed");
    now.tv_sec as f64 + now.tv_nsec as f64 / 1e9
}

/// Elsewhere, wall time since the first call — noisier, but the same shape.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn thread_cpu_seconds() -> f64 {
    use std::sync::OnceLock;
    use std::time::Instant;
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64()
}

fn cpu_seconds(f: &dyn Fn()) -> f64 {
    let start = thread_cpu_seconds();
    f();
    thread_cpu_seconds() - start
}

fn registry() -> Registry {
    [
        "a user with role {word} opens the page {word}",
        "the title is visible 😀",
    ]
    .iter()
    .enumerate()
    .fold(create_registry(), |r, (i, expression)| {
        add_step(&r, expression, "steps.rs", i + 1, Handler::noop(), None).unwrap()
    })
}

#[test]
fn parsing_and_planning_is_linear_in_the_length_of_the_oath() {
    let registry = registry();
    let workspace = empty_workspace();
    let run = |text: &str| {
        let planned = plan(&parse("rules.md", text), &registry, &workspace);
        // Guard the test itself: the oath must be matching steps, not skipping them.
        assert!(!planned.examples.is_empty());
    };
    let short = oath(SHORT_LINES);
    let long = oath(SHORT_LINES * COPIES);
    let many_short = || (0..COPIES).for_each(|_| run(&short));
    let one_long = || run(&long);

    // Warm up both before measuring either.
    many_short();
    one_long();
    let mut short_s = f64::INFINITY;
    let mut long_s = f64::INFINITY;
    for _ in 0..ROUNDS {
        short_s = short_s.min(cpu_seconds(&many_short));
        long_s = long_s.min(cpu_seconds(&one_long));
    }
    assert!(
        long_s / short_s < BOUND,
        "{COPIES} oaths of {SHORT_LINES} lines: {short_s}s CPU; one of {}: {long_s}s CPU",
        SHORT_LINES * COPIES
    );
}
