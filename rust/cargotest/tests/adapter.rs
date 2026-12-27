//! Unit tests for the adapter's per-example runner (the libtest binding itself
//! is exercised end-to-end by the sample project in examples/rust-cargotest).

use std::any::Any;
use std::rc::Rc;
use varar_cargotest::run_one;
use varar_core::handler::Handler;
use varar_core::reference::empty_workspace;
use varar_core::registry::{Registry, add_step, create_registry};
use varar_core::step_kind::StepKind;
use varar_core::value::Value;

fn build_registry() -> Registry {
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
fn a_matching_example_passes() {
    let source = "# Q\n\nthe answer is 42.";
    assert!(
        run_one("q.md", source, "q.md", build_registry, context, 0, &empty_workspace()).is_ok()
    );
}

#[test]
fn a_mismatching_example_fails_with_a_rendered_message() {
    let source = "# Q\n\nthe answer is 41.";
    let err = run_one("q.md", source, "q.md", build_registry, context, 0, &empty_workspace())
        .unwrap_err();
    assert!(err.contains("Cell mismatch"), "unexpected render: {err}");
    assert!(err.contains("41") && err.contains("42"));
}

// ADR 0021: what a state acquired is released by dropping it when the example
// ends. A factory may take the example's run context; a panic in `drop` fails
// the example, reported after the example's own failure, which `cargo test`
// can show only one of.
mod release {
    use super::*;
    use varar_cargotest::RunContext;

    struct Jammed;

    impl Drop for Jammed {
        fn drop(&mut self) {
            panic!("the door jammed");
        }
    }

    fn jammed_context(_file: &str, _run: &RunContext) -> Rc<dyn Any> {
        Rc::new(Jammed) as Rc<dyn Any>
    }

    fn sensor_registry() -> Registry {
        add_step(
            &create_registry(),
            "the answer is {int}",
            "s.rs",
            1,
            Handler::new(|_state, _args| {
                Ok(varar_core::handler::StepOutput::Compared(Some(Value::Int(42))))
            }),
            Some(StepKind::Sensor),
        )
        .unwrap()
    }

    #[test]
    fn a_passing_example_whose_release_panics_fails_with_the_release_error() {
        let source = "# Q\n\nthe answer is 42.";
        let err =
            run_one("q.md", source, "q.md", sensor_registry, jammed_context, 0, &empty_workspace())
                .unwrap_err();
        assert_eq!(
            err,
            "releasing the example's state failed\nwhile releasing the example's state:\n  - the door jammed"
        );
    }

    #[test]
    fn a_release_error_is_appended_after_the_examples_own_failure() {
        let source = "# Q\n\nthe answer is 41.";
        let err =
            run_one("q.md", source, "q.md", sensor_registry, jammed_context, 0, &empty_workspace())
                .unwrap_err();
        assert!(err.starts_with("Cell mismatch"), "own failure first: {err}");
        assert!(err.ends_with("\nwhile releasing the example's state:\n  - the door jammed"));
    }
}

// The drift gate (ADR 0002). Having reconcile_drift available is not the same as
// calling it — an adapter can be fully conformance-green and reconcile nothing
// (issue #69). `trials` is where cargotest does it, so assert on what it returns.
// The end-to-end counterpart is the adapter smoke contract, which runs the real
// `cargo test` against a drifted baseline; see conformance/adapter/README.md.
mod drift_gate {
    use super::{build_registry, context};
    use std::path::{Path, PathBuf};
    use varar_cargotest::{trials, trials_and_notices};
    use varar_core::drift::LOCK_HEADER;

    // A prose paragraph the plan never turns into an example, followed by one it
    // does. Recording the prose in the baseline is what a renamed or deleted step
    // definition leaves behind — the same probe conformance/adapter/smoke.sh uses.
    const PROSE: &str = "You're really not going to like it";

    struct TempProject(PathBuf);

    impl TempProject {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!("varar-cargotest-{name}"));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(
                root.join("varar.config.json"),
                r#"{"docs":{"include":["*.md"],"exclude":[]},"steps":[]}"#,
            )
            .unwrap();
            std::fs::write(root.join("q.md"), format!("{PROSE}.\n\nthe answer is 42.\n")).unwrap();
            Self(root)
        }

        fn path(&self) -> &Path {
            &self.0
        }

        fn drift_the_baseline(&self) {
            std::fs::write(
                self.0.join("varar.lock"),
                format!("{LOCK_HEADER}\nq.md\t{PROSE}\nq.md\tthe answer is 42\n"),
            )
            .unwrap();
        }

        // The same drift, recorded in a version 2 varar.lock.json (ADR 0017).
        fn drift_the_legacy_baseline(&self) {
            std::fs::write(
                self.0.join("varar.lock.json"),
                format!(
                    r#"{{"version":2,"oaths":{{"q.md":{{"sourceHash":"fnv1a:00000000","examples":[{{"name":"{PROSE}","line":1}}]}}}}}}"#
                ),
            )
            .unwrap();
        }

        fn read_lock(&self) -> String {
            std::fs::read_to_string(self.0.join("varar.lock")).unwrap()
        }

        fn has_legacy_lock(&self) -> bool {
            self.0.join("varar.lock.json").exists()
        }
    }

    impl Drop for TempProject {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn drift_trials(trials: &[libtest_mimic::Trial]) -> Vec<&str> {
        trials
            .iter()
            .map(|t| t.name())
            .filter(|n| n.contains("varar:drift"))
            .collect()
    }

    // One test, three phases, on purpose. `VARAR_UPDATE` is process-global and
    // cargo runs test functions on parallel threads, so as separate #[test]s the
    // update phase leaks its env var into the others and they stop seeing drift —
    // a green run that proves nothing. Sequencing them here is what keeps the
    // no-drift assertions honest.
    #[test]
    fn reconciles_detects_and_accepts_drift() {
        // A clean run records the baseline and reports no drift.
        let project = TempProject::new("clean");
        let clean = trials(project.path(), build_registry, context);
        assert_eq!(drift_trials(&clean), Vec::<&str>::new());
        assert!(project.read_lock().contains("q.md"));

        // A drifted baseline yields a failing trial, and is preserved rather than
        // silently re-recorded while the drift stands.
        let project = TempProject::new("drifted");
        project.drift_the_baseline();
        let before = project.read_lock();
        let drifted = trials(project.path(), build_registry, context);
        assert!(
            !drift_trials(&drifted).is_empty(),
            "no drift trial in: {:?}",
            drifted.iter().map(|t| t.name()).collect::<Vec<_>>()
        );
        assert_eq!(before, project.read_lock());

        // A legacy varar.lock.json is still read, so its drift is caught too.
        let project = TempProject::new("legacy-drifted");
        project.drift_the_legacy_baseline();
        let legacy = trials(project.path(), build_registry, context);
        assert!(!drift_trials(&legacy).is_empty());
        assert!(project.has_legacy_lock(), "an unacknowledged drift writes nothing");

        // VARAR_UPDATE=1 accepts the drift and re-records — as varar.lock,
        // retiring the legacy file.
        let project = TempProject::new("accepted");
        project.drift_the_legacy_baseline();
        // SAFETY: no other thread reads the environment here — this test owns the
        // whole drift sequence, which is why the three phases share one function.
        unsafe { std::env::set_var("VARAR_UPDATE", "1") };
        let accepted = trials(project.path(), build_registry, context);
        unsafe { std::env::remove_var("VARAR_UPDATE") };
        assert_eq!(drift_trials(&accepted), Vec::<&str>::new());
        assert!(!project.read_lock().contains(PROSE));
        assert!(project.read_lock().starts_with(LOCK_HEADER));
        assert!(!project.has_legacy_lock());
    }

    // #120: a paragraph the baseline does not know that is an example now is
    // reported when the run rewrites the baseline — never as a failing trial.
    // Holds whether or not the drift test's VARAR_UPDATE leaks in: either way
    // this baseline has no drift, so it is rewritten.
    #[test]
    fn reports_a_paragraph_that_became_an_example_when_it_rewrites_the_baseline() {
        let project = TempProject::new("new-example");
        std::fs::write(project.path().join("varar.lock"), format!("{LOCK_HEADER}\nq.md\n"))
            .unwrap();
        let (trials, notices) = trials_and_notices(project.path(), build_registry, context);
        assert_eq!(drift_trials(&trials), Vec::<&str>::new());
        assert_eq!(
            notices,
            vec![
                "varar: q.md:3 became an example: \"the answer is 42\" \u{2014} if that sentence is explanation, reword it so it matches no step"
            ]
        );
        assert!(project.read_lock().contains("q.md\tthe answer is 42"));

        // A first run, with no baseline at all, reports nothing.
        let project = TempProject::new("new-example-first-run");
        let (_, notices) = trials_and_notices(project.path(), build_registry, context);
        assert_eq!(notices, Vec::<String>::new());
    }
}

// Plan diagnostics fail the run (ADR 0016): an ambiguous step or a broken
// reference plans to no example, so without a failing trial the suite would be
// green having checked nothing. The end-to-end counterpart is the smoke
// contract's diagnostic-fails check.
mod plan_diagnostics {
    use super::{build_registry, context};
    use varar_cargotest::{diagnostic_failures, trials};
    use varar_config::parse_config;
    use varar_core::diagnostics::DiagnosticLevels;
    use varar_core::handler::Handler;
    use varar_core::parse::parse;
    use varar_core::reference::build_workspace;
    use varar_core::registry::{Registry, add_step};
    use varar_core::step_kind::StepKind;
    use varar_runner::{plan_oath, plan_oath_with_levels};

    fn ambiguous_registry() -> Registry {
        add_step(
            &build_registry(),
            "the answer is 42",
            "s.rs",
            2,
            Handler::sync0(|_state| Ok(None)),
            Some(StepKind::Sensor),
        )
        .unwrap()
    }

    fn failures(rel: &str, source: &str, registry: Registry) -> Vec<(String, String)> {
        let workspace = build_workspace(&[parse(rel, source)]);
        diagnostic_failures(rel, &plan_oath(rel, source, &registry, &workspace))
    }

    #[test]
    fn a_dangling_reference_is_one_failing_trial_located_at_the_link() {
        let got =
            failures("dangling.md", "# Dangling\n\n[Nowhere](./nowhere.md)\n", build_registry());
        assert_eq!(got.len(), 1, "{got:?}");
        assert_eq!(got[0].0, "dangling.md::varar:diagnostic:reference-not-found");
        assert!(
            got[0].1.starts_with(
                "dangling.md:3:1: Reference to \"Nowhere\" points at \"nowhere.md\", which is not an oath in this workspace."
            ),
            "{}",
            got[0].1
        );
    }

    #[test]
    fn an_ambiguous_step_is_one_failing_trial_located_at_the_step() {
        let got = failures("q.md", "# Q\n\nthe answer is 42.\n", ambiguous_registry());
        assert_eq!(got.len(), 1, "{got:?}");
        assert_eq!(got[0].0, "q.md::varar:diagnostic:ambiguous-match");
        assert!(
            got[0]
                .1
                .starts_with("q.md:3:1: Ambiguous step: \"the answer is 42\"\nMatched by:\n"),
            "{}",
            got[0].1
        );
    }

    // #220: a prose-only oath runs nothing, so it fails rather than pass by default.
    #[test]
    fn a_prose_only_oath_is_one_failing_trial_located_at_its_heading() {
        let got = failures("p.md", "# Prose\n\nNothing here matches a step.\n", build_registry());
        assert_eq!(got.len(), 1, "{got:?}");
        assert_eq!(got[0].0, "p.md::varar:diagnostic:oath-without-examples");
        assert!(got[0].1.starts_with("p.md:1:1: This oath has no example:"), "{}", got[0].1);
    }

    // #220: an example with no sensor is a warning by default, which a run
    // ignores; the config's `diagnostics` can make it an error, which fails.
    #[test]
    fn an_example_without_a_sensor_fails_the_run_only_when_the_config_says_error() {
        let registry = || {
            add_step(
                &build_registry(),
                "I wait",
                "s.rs",
                3,
                Handler::sync0(|_state| Ok(None)),
                Some(StepKind::Stimulus),
            )
            .unwrap()
        };
        let (rel, source) = ("w.md", "# W\n\nI wait.\n");
        let workspace = build_workspace(&[parse(rel, source)]);
        let at = |levels: &DiagnosticLevels| {
            let execution = plan_oath_with_levels(rel, source, &registry(), &workspace, levels);
            diagnostic_failures(rel, &execution)
        };
        let configured = |json: &str| parse_config(json, "varar.config.json").unwrap().diagnostics;

        let got = at(&configured(r#"{"diagnostics":{"example-without-sensor":"error"}}"#));
        assert_eq!(got.len(), 1, "{got:?}");
        assert_eq!(got[0].0, "w.md::varar:diagnostic:example-without-sensor");
        assert_eq!(
            got[0].1,
            "w.md:3:1: This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes."
        );
        assert_eq!(at(&configured(r#"{"diagnostics":{"example-without-sensor":"warn"}}"#)), vec![]);
        assert_eq!(at(&configured(r#"{"diagnostics":{"example-without-sensor":"off"}}"#)), vec![]);
        assert_eq!(at(&configured("{}")), vec![]);
        // The default levels are what `plan_oath` plans with.
        assert_eq!(failures(rel, source, registry()), vec![]);
    }

    // Wired into `trials`: the level comes from the project's varar.config.json.
    #[test]
    fn trials_fail_an_example_without_a_sensor_when_the_config_says_error() {
        fn stimulus_only() -> Registry {
            add_step(
                &build_registry(),
                "I wait",
                "s.rs",
                3,
                Handler::sync0(|_state| Ok(None)),
                Some(StepKind::Stimulus),
            )
            .unwrap()
        }
        let run = |dir: &str, diagnostics: &str| {
            let root = std::env::temp_dir().join(dir);
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            std::fs::write(
                root.join("varar.config.json"),
                format!(
                    r#"{{"docs":{{"include":["*.md"],"exclude":[]}},"steps":[]{diagnostics}}}"#
                ),
            )
            .unwrap();
            std::fs::write(root.join("w.md"), "# W\n\nI wait.\n").unwrap();
            let all = trials(&root, stimulus_only, context);
            let names: Vec<String> = all.iter().map(|t| t.name().to_string()).collect();
            let args = libtest_mimic::Arguments {
                test_threads: Some(1),
                quiet: true,
                ..libtest_mimic::Arguments::default()
            };
            let conclusion = libtest_mimic::run(&args, all);
            let _ = std::fs::remove_dir_all(&root);
            (names, conclusion.num_passed, conclusion.num_failed)
        };

        let error = run(
            "varar-cargotest-sensorless-error",
            r#","diagnostics":{"example-without-sensor":"error"}"#,
        );
        assert_eq!(
            error,
            (
                vec![
                    "w.md::varar:diagnostic:example-without-sensor".to_string(),
                    "w.md::W".to_string()
                ],
                1,
                1
            )
        );
        // Not configured: a warning, which the run ignores.
        let default = run("varar-cargotest-sensorless-default", "");
        assert_eq!(default, (vec!["w.md::W".to_string()], 1, 0));
    }

    #[test]
    fn an_oath_without_diagnostics_has_none() {
        assert_eq!(failures("q.md", "# Q\n\nthe answer is 42.\n", build_registry()), vec![]);
    }

    // Wired into `trials`, even for an oath that plans to no example.
    #[test]
    fn trials_carry_a_failing_trial_for_an_oath_with_no_examples() {
        let root = std::env::temp_dir().join("varar-cargotest-diagnostics");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("varar.config.json"),
            r#"{"docs":{"include":["*.md"],"exclude":[]},"steps":[]}"#,
        )
        .unwrap();
        std::fs::write(root.join("dangling.md"), "[Nowhere](./nowhere.md)\n").unwrap();
        let all = trials(&root, build_registry, context);
        let names: Vec<&str> = all.iter().map(|t| t.name()).collect();
        assert_eq!(names, vec!["dangling.md::varar:diagnostic:reference-not-found"]);
        let _ = std::fs::remove_dir_all(&root);
    }
}

// Groups (ADR 0020): VARAR_GROUP picks a group, the examples outside it are
// reported `ignored` by `cargo test` and recorded as skipped, and a group the
// config does not declare fails before any example runs. The end-to-end
// counterpart is the smoke contract's group-skips and unknown-group-fails.
mod groups {
    use super::{build_registry, context};
    use libtest_mimic::Arguments;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};
    use varar_cargotest::trials_in_group;
    use varar_runner::Results;

    fn project(name: &str, selection: Option<&str>) -> PathBuf {
        let root = std::env::temp_dir().join(format!("varar-cargotest-groups-{name}"));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("varar.config.json"),
            r#"{"docs":{"include":["*.md"],"exclude":[]},"steps":[],
               "groups":{"smoke":{"select":"tag","tags":["smoke"]},
                         "picked":{"select":"file","path":"picked.select"}}}"#,
        )
        .unwrap();
        std::fs::write(
            root.join("q.md"),
            "# Q\n\n<!-- @smoke -->\nthe answer is 42.\n\n---\n\nthe answer is 43.\n",
        )
        .unwrap();
        if let Some(text) = selection {
            std::fs::write(root.join("picked.select"), text).unwrap();
        }
        root
    }

    /// Run the `smoke` group of `root` with these `cargo test` arguments, as
    /// `run` does: `(passed, failed, ignored)` and the record written, if any.
    fn run_smoke(root: &Path, args: Arguments) -> ((u64, u64, u64), Option<String>) {
        let results = Arc::new(Mutex::new(Results::in_group(Some("smoke".to_string()))));
        let (trials, _) =
            trials_in_group(root, build_registry, context, Some("smoke"), &results).unwrap();
        let args = Arguments {
            test_threads: Some(1),
            quiet: true,
            ..args
        };
        let c = libtest_mimic::run(&args, trials);
        results.lock().unwrap().flush_all(root);
        let written = std::fs::read_to_string(root.join(".varar/smoke/q.md.json")).ok();
        ((c.num_passed, c.num_failed, c.num_ignored), written)
    }

    fn statuses(record: &str) -> Vec<&str> {
        record
            .lines()
            .filter_map(|l| l.trim().strip_prefix(r#""status": ""#))
            .map(|s| s.trim_end_matches(['"', ',']))
            .collect()
    }

    #[test]
    fn an_example_outside_the_group_is_an_ignored_trial_recorded_as_skipped() {
        let root = project("tag", None);
        let (counts, written) = run_smoke(&root, Arguments::default());
        assert_eq!(counts, (1, 0, 1));
        let written = written.unwrap();
        assert!(written.contains(r#""group": "smoke""#), "{written}");
        assert_eq!(statuses(&written), vec!["passed", "skipped"], "{written}");
        assert!(!root.join(".varar/q.md.json").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    // #194: a flag that runs ignored trials must not turn a skipped example
    // into a passed one.
    #[test]
    fn no_flag_makes_an_example_outside_the_group_pass() {
        let root = project("include-ignored", None);
        let args = Arguments {
            include_ignored: true,
            ..Arguments::default()
        };
        let (counts, written) = run_smoke(&root, args);
        assert_eq!(counts, (1, 0, 1));
        assert_eq!(statuses(&written.unwrap()), vec!["passed", "skipped"]);
        let _ = std::fs::remove_dir_all(&root);

        let root = project("ignored", None);
        let args = Arguments {
            ignored: true,
            ..Arguments::default()
        };
        let (counts, _) = run_smoke(&root, args);
        assert_eq!(counts.0, 0, "nothing passes under --ignored");
        let _ = std::fs::remove_dir_all(&root);
    }

    // #195: the record lists the examples `cargo test` ran, in the group or
    // not, so a name filter leaves out the skipped ones it filtered too.
    #[test]
    fn a_name_filter_records_only_the_examples_it_ran() {
        let root = project("filter-in", None);
        let args = Arguments {
            filter: Some("42".to_string()),
            ..Arguments::default()
        };
        let (counts, written) = run_smoke(&root, args);
        assert_eq!(counts, (1, 0, 0));
        assert_eq!(statuses(&written.unwrap()), vec!["passed"]);
        let _ = std::fs::remove_dir_all(&root);

        let root = project("filter-out", None);
        let args = Arguments {
            filter: Some("43".to_string()),
            ..Arguments::default()
        };
        let (counts, written) = run_smoke(&root, args);
        assert_eq!(counts, (0, 0, 1));
        assert_eq!(statuses(&written.unwrap()), vec!["skipped"]);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn no_group_runs_every_example() {
        let root = project("none", None);
        let results = Arc::new(Mutex::new(Results::new()));
        let (trials, _) = trials_in_group(&root, build_registry, context, None, &results).unwrap();
        let args = Arguments {
            test_threads: Some(1),
            quiet: true,
            ..Arguments::default()
        };
        let c = libtest_mimic::run(&args, trials);
        assert_eq!((c.num_passed, c.num_failed, c.num_ignored), (1, 1, 0));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn an_undeclared_group_fails_before_any_example_runs() {
        let root = project("unknown", None);
        let results = Arc::new(Mutex::new(Results::new()));
        let err = trials_in_group(&root, build_registry, context, Some("nope"), &results)
            .err()
            .unwrap();
        assert_eq!(
            err,
            "VARAR_GROUP=nope names no group in varar.config.json (declared: picked, smoke)"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_missing_selection_file_or_a_line_selecting_nothing_fails_the_run() {
        let root = project("missing", None);
        let results = Arc::new(Mutex::new(Results::new()));
        let err = trials_in_group(&root, build_registry, context, Some("picked"), &results)
            .err()
            .unwrap();
        assert_eq!(err, "picked.select: the selection file of group \"picked\" does not exist");

        let root = project("stray", Some("q.md\ngone.md\n"));
        let err = trials_in_group(&root, build_registry, context, Some("picked"), &results)
            .err()
            .unwrap();
        assert_eq!(err, "picked.select:2: no example is in gone.md");
        let _ = std::fs::remove_dir_all(&root);
    }
}
