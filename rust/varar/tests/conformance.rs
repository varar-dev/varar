//! Registry / plan / trace conformance gates — the three stages deferred from
//! `varar-core` (which gates only var-doc). Mirrors the Java `var` module's
//! `ConformanceTest`: for every bundle in the shared corpus, load its Rust step
//! fixture, build the registry, and assert the registry/plan/trace artifacts
//! byte-for-byte against the committed goldens.
//!
//! Fixtures live alongside every other language's `*.steps.*` in
//! `conformance/bundles/<n>/<stem>.steps.rs`, reached via `#[path]`. Each
//! exposes `register(&mut Steps)` and `state() -> Value` (the
//! per-example initial state). The bundle→fixture map is an explicit,
//! compiler-checked `match`, like Java's `loadFixture` switch.
//!
//! A bundle may have several step files. They register in name order — the
//! order every port loads them in — on ONE builder, each with its own context
//! type (`bundle!(a as "a", b as "b", …)`, any number of them).

use std::fs;
use std::path::{Path, PathBuf};
use varar_core::reference::build_workspace;

use std::any::Any;
use std::rc::Rc;

use varar::{Registry, RunContext, Steps};
use varar_core::conformance::{
    run_conformance_with_levels, to_plan_artifact, to_registry_artifact,
};
use varar_core::diagnostics::{DEFAULT_DIAGNOSTIC_LEVELS, DiagnosticLevel, DiagnosticLevels};
use varar_core::json_value::parse_json_value;
use varar_core::parse::parse;
use varar_core::plan::plan_with_levels;
use varar_core::value::Value;

// Fixtures live in the shared corpus (siblings of every `*.steps.ts`), pulled
// in by path. Declared at the test's top level so the path base is
// `rust/var/tests/`.
#[path = "../../../conformance/bundles/01-roman-numerals/numerals.steps.rs"]
mod b01;
#[path = "../../../conformance/bundles/02-context-isolation/counter.steps.rs"]
mod b02;
#[path = "../../../conformance/bundles/03-expected-failure/division.steps.rs"]
mod b03;
#[path = "../../../conformance/bundles/04-tables-and-docstrings/echo.steps.rs"]
mod b04;
#[path = "../../../conformance/bundles/05-ambiguous-match/cukes.steps.rs"]
mod b05;
#[path = "../../../conformance/bundles/06-doc-string-mismatch/echo.steps.rs"]
mod b06;
#[path = "../../../conformance/bundles/07-row-check-mismatch/report.steps.rs"]
mod b07;
#[path = "../../../conformance/bundles/08-string-capture/greet.steps.rs"]
mod b08;
#[path = "../../../conformance/bundles/09-expected-message-mismatch/boom.steps.rs"]
mod b09;
#[path = "../../../conformance/bundles/10-error-fence-without-step/cukes.steps.rs"]
mod b10;
#[path = "../../../conformance/bundles/11-emoji-offsets/greet.steps.rs"]
mod b11;
#[path = "../../../conformance/bundles/12-combining-marks/greet.steps.rs"]
mod b12;
#[path = "../../../conformance/bundles/13-custom-parameter-type/airports.steps.rs"]
mod b13;
#[path = "../../../conformance/bundles/14-stateless-steps/squares.steps.rs"]
mod b14;
#[path = "../../../conformance/bundles/15-custom-parameter-format/money.steps.rs"]
mod b15;
#[path = "../../../conformance/bundles/16-stimulus-state-replacement/replace.steps.rs"]
mod b16;
#[path = "../../../conformance/bundles/17-unexpected-pass/quiet.steps.rs"]
mod b17;
#[path = "../../../conformance/bundles/18-multi-table-example/basket.steps.rs"]
mod b18;
#[path = "../../../conformance/bundles/19-emphasis-parameter/mention.steps.rs"]
mod b19;
#[path = "../../../conformance/bundles/20-reference-splice/library.steps.rs"]
mod b20;
#[path = "../../../conformance/bundles/21-reference-consumed/library.steps.rs"]
mod b21;
#[path = "../../../conformance/bundles/22-reference-ambiguous-anchor/library.steps.rs"]
mod b22;
#[path = "../../../conformance/bundles/23-reference-only-example/library.steps.rs"]
mod b23;
#[path = "../../../conformance/bundles/24-matching-boundaries/boundaries.steps.rs"]
mod b24;
#[path = "../../../conformance/bundles/25-reference-param-mismatch/library.steps.rs"]
mod b25;
#[path = "../../../conformance/bundles/26-partial-table-records/matching.steps.rs"]
mod b26;
#[path = "../../../conformance/bundles/27-stimulus-returns-nothing/nothing.steps.rs"]
mod b27;
#[path = "../../../conformance/bundles/29-shared-parameter-type/flights.steps.rs"]
mod b29_flights;
#[path = "../../../conformance/bundles/29-shared-parameter-type/places.steps.rs"]
mod b29_places;
#[path = "../../../conformance/bundles/30-float-parameter/halves.steps.rs"]
mod b30;
#[path = "../../../conformance/bundles/31-state-release/garden.steps.rs"]
mod b31_garden;
#[path = "../../../conformance/bundles/31-state-release/house.steps.rs"]
mod b31_house;
#[path = "../../../conformance/bundles/32-tag-comments/total.steps.rs"]
mod b32;
#[path = "../../../conformance/bundles/33-oath-without-examples/total.steps.rs"]
mod b33;
#[path = "../../../conformance/bundles/34-tagged-empty-oath/total.steps.rs"]
mod b34;
#[path = "../../../conformance/bundles/35-soft-line-breaks/coach.steps.rs"]
mod b35;
#[path = "../../../conformance/bundles/36-example-without-sensor/total.steps.rs"]
mod b36;
#[path = "../../../conformance/bundles/37-image-comparison/shapes.steps.rs"]
mod b37;
#[path = "../../../conformance/bundles/38-comparator-wildcard/shapes.steps.rs"]
mod b38;
#[path = "../../../conformance/bundles/39-replacement/replacement.steps.rs"]
mod b39;

// Each step file has its OWN context type, so the fixtures cannot share one
// function-pointer type. This macro erases that difference: it registers the
// bundle's step files — in the order given, which is name order — on one
// builder, re-typed per file with `with_state`, and boxes a state factory that
// hands each step file its own state. Every arm yields the same
// `(Registry, ContextFactory)` pair.
type ContextFactory = Box<dyn Fn(&str, &RunContext) -> Rc<dyn Any>>;

/// A fixture's `state` — `fn() -> Ctx`, or `fn(&RunContext) -> Ctx` for one
/// that releases something and wants to see the example's failure (ADR 0021).
/// `M` only tells the two shapes apart.
trait StateFn<C, M> {
    fn make(&self, run: &RunContext) -> C;
}

impl<C, F: Fn() -> C> StateFn<C, ()> for F {
    fn make(&self, _run: &RunContext) -> C {
        self()
    }
}

impl<C, F: Fn(&RunContext) -> C> StateFn<C, RunContext> for F {
    fn make(&self, run: &RunContext) -> C {
        self(run)
    }
}

fn make_state<C: 'static, M>(state: impl StateFn<C, M>, run: &RunContext) -> Rc<dyn Any> {
    Rc::new(state.make(run))
}

/// Whether `source_file` (a registration's `file!()`-style path) is the step
/// file `<stem>.steps.rs`.
fn is_step_file(source_file: &str, stem: &str) -> bool {
    Path::new(source_file)
        .file_name()
        .is_some_and(|name| name.to_string_lossy() == format!("{stem}.steps.rs"))
}

macro_rules! bundle {
    ($m:ident) => {{
        let mut s = Steps::new();
        $m::register(&mut s);
        let factory: ContextFactory = Box::new(|_, run| make_state($m::state, run));
        (s.into_registry(), factory)
    }};
    // Several step files, registered in the order given (name order) on one
    // builder, re-typed per file with `with_state`. The stems name the files,
    // so the factory can tell whose state is being asked for.
    ($($m:ident as $stem:literal),+ $(,)?) => {{
        let s = Steps::<()>::new();
        $(
            let mut s = s.with_state();
            $m::register(&mut s);
        )+
        let factory: ContextFactory = Box::new(|file, run| {
            $(
                if is_step_file(file, $stem) {
                    return make_state($m::state, run);
                }
            )+
            panic!("no state for step file {file}")
        });
        (s.into_registry(), factory)
    }};
}

fn fixture(bundle: &str) -> (Registry, ContextFactory) {
    match bundle {
        "01-roman-numerals" => bundle!(b01),
        "02-context-isolation" => bundle!(b02),
        "03-expected-failure" => bundle!(b03),
        "04-tables-and-docstrings" => bundle!(b04),
        "05-ambiguous-match" => bundle!(b05),
        "06-doc-string-mismatch" => bundle!(b06),
        "07-row-check-mismatch" => bundle!(b07),
        "08-string-capture" => bundle!(b08),
        "09-expected-message-mismatch" => bundle!(b09),
        "10-error-fence-without-step" => bundle!(b10),
        "11-emoji-offsets" => bundle!(b11),
        "12-combining-marks" => bundle!(b12),
        "13-custom-parameter-type" => bundle!(b13),
        "14-stateless-steps" => bundle!(b14),
        "15-custom-parameter-format" => bundle!(b15),
        "16-stimulus-state-replacement" => bundle!(b16),
        "17-unexpected-pass" => bundle!(b17),
        "18-multi-table-example" => bundle!(b18),
        "19-emphasis-parameter" => bundle!(b19),
        "20-reference-splice" => bundle!(b20),
        "25-reference-param-mismatch" => bundle!(b25),
        "21-reference-consumed" => bundle!(b21),
        "23-reference-only-example" => bundle!(b23),
        "22-reference-ambiguous-anchor" => bundle!(b22),
        "24-matching-boundaries" => bundle!(b24),
        "26-partial-table-records" => bundle!(b26),
        "27-stimulus-returns-nothing" => bundle!(b27),
        "29-shared-parameter-type" => {
            bundle!(b29_flights as "flights", b29_places as "places")
        }
        "30-float-parameter" => bundle!(b30),
        "31-state-release" => bundle!(b31_garden as "garden", b31_house as "house"),
        "32-tag-comments" => bundle!(b32),
        "33-oath-without-examples" => bundle!(b33),
        "34-tagged-empty-oath" => bundle!(b34),
        "35-soft-line-breaks" => bundle!(b35),
        "36-example-without-sensor" => bundle!(b36),
        "37-image-comparison" => bundle!(b37),
        "38-comparator-wildcard" => bundle!(b38),
        "39-replacement" => bundle!(b39),
        other => panic!("no Rust step fixture for bundle {other}"),
    }
}

/// A bundle is one oath (example.md) plus, for a bundle that exercises
/// reference blocks (ADR 0016), the other oaths it links to — every other `.md`
/// in the bundle directory. They are parsed under their bare file names, so
/// `./shared.md` resolves the same way in every port.
fn bundle_docs(dir: &Path) -> (varar_core::ast::Doc, varar_core::reference::OathWorkspace) {
    let mut paths: Vec<PathBuf> = fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "md"))
        .collect();
    paths.sort();
    let docs: Vec<_> = paths
        .iter()
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            parse(&name, &fs::read_to_string(p).unwrap())
        })
        .collect();
    let doc = docs
        .iter()
        .find(|d| d.path == "example.md")
        .expect("bundle has no example.md")
        .clone();
    (doc, build_workspace(&docs))
}

fn bundles_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../conformance/bundles")
}

fn bundle_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = fs::read_dir(bundles_dir())
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir())
        .filter(|p| !inexpressible_in_rust(p))
        .collect();
    dirs.sort();
    dirs
}

/// A bundle whose case Rust cannot express — one that would not compile — says
/// so in its `bundle.json` (`inexpressible.rust`, #172), and is skipped here.
/// The TypeScript language-coverage gate fails any other bundle that lacks a
/// Rust fixture, so this skip is never silent.
fn inexpressible_in_rust(bundle: &Path) -> bool {
    let Ok(text) = fs::read_to_string(bundle.join("bundle.json")) else {
        return false;
    };
    match parse_json_value(&text).expect("bundle.json is valid JSON") {
        Value::Map(manifest) => matches!(
            manifest.get("inexpressible"),
            Some(Value::Map(inexpressible)) if inexpressible.contains_key("rust")
        ),
        _ => false,
    }
}

/// A bundle may set the level of a configurable diagnostic, as
/// varar.config.json's `diagnostics` does: `diagnostics.json`, an object from
/// code to level. No file, no levels: every default.
fn bundle_levels(bundle: &Path) -> DiagnosticLevels {
    let Ok(text) = fs::read_to_string(bundle.join("diagnostics.json")) else {
        return DiagnosticLevels::default();
    };
    let Value::Map(entries) = parse_json_value(&text).expect("diagnostics.json is valid JSON")
    else {
        panic!("diagnostics.json must be an object");
    };
    entries
        .iter()
        .fold(DiagnosticLevels::default(), |levels, (name, level)| {
            let (code, _) = DEFAULT_DIAGNOSTIC_LEVELS
                .iter()
                .find(|(code, _)| code.as_str() == name)
                .unwrap_or_else(|| panic!("diagnostics.json: unknown code {name}"));
            let level = match level {
                Value::String(level) => DiagnosticLevel::parse(level),
                _ => None,
            }
            .unwrap_or_else(|| panic!("diagnostics.json: bad level for {name}"));
            levels.with(*code, level).expect("a configurable code")
        })
}

fn name_of(dir: &Path) -> String {
    dir.file_name().unwrap().to_string_lossy().into_owned()
}

fn golden(dir: &Path, artifact: &str) -> String {
    fs::read_to_string(dir.join("golden").join(artifact)).unwrap()
}

#[test]
fn registry_matches_golden() {
    let mut fails = Vec::new();
    for dir in bundle_dirs() {
        let name = name_of(&dir);
        let (registry, _) = fixture(&name);
        // By CONTENT, not bytes — see the note in core's doc gate.
        let expected =
            parse_json_value(&golden(&dir, "registry.json")).expect("golden is valid JSON");
        if to_registry_artifact(&registry) != expected {
            fails.push(name);
        }
    }
    assert!(fails.is_empty(), "registry.json mismatches: {fails:?}");
}

#[test]
fn plan_matches_golden() {
    let mut fails = Vec::new();
    for dir in bundle_dirs() {
        let name = name_of(&dir);
        let (registry, _) = fixture(&name);
        let (doc, workspace) = bundle_docs(&dir);
        let execution = plan_with_levels(&doc, &registry, &workspace, &bundle_levels(&dir));
        // By CONTENT, not bytes — see the note in core's doc gate.
        let expected = parse_json_value(&golden(&dir, "plan.json")).expect("golden is valid JSON");
        if to_plan_artifact(&execution) != expected {
            fails.push(name);
        }
    }
    assert!(fails.is_empty(), "plan.json mismatches: {fails:?}");
}

#[test]
fn trace_matches_golden() {
    let mut fails = Vec::new();
    for dir in bundle_dirs() {
        let name = name_of(&dir);
        let (registry, state) = fixture(&name);
        let (doc, workspace) = bundle_docs(&dir);
        let artifacts =
            run_conformance_with_levels(&doc, &registry, &state, &workspace, &bundle_levels(&dir));
        // By CONTENT, not bytes — see the note in core's doc gate.
        let expected = parse_json_value(&golden(&dir, "trace.json")).expect("golden is valid JSON");
        if artifacts.trace != expected {
            fails.push(name);
        }
    }
    assert!(fails.is_empty(), "trace.json mismatches: {fails:?}");
}
