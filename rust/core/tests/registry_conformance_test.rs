//! The registry conformance corpus (`conformance/registry/`): what building a
//! registry says when a project's declarations are wrong. Every port runs the
//! same cases through its pure build function and must fail with the same
//! words — see `conformance/registry/README.md` for the harness rule.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use varar_core::comparator::ComparatorRegistration;
use varar_core::handler::Handler;
use varar_core::json_value::parse_json_value;
use varar_core::registry::{Definitions, ParameterTypeDefinition, StepDefinition, build_registry};
use varar_core::step_kind::StepKind;
use varar_core::value::Value;

fn case_paths() -> Vec<PathBuf> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../conformance/registry/cases");
    let mut paths: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    paths.sort();
    paths
}

type Object = BTreeMap<String, Value>;

fn object(value: &Value) -> &Object {
    match value {
        Value::Map(map) => map,
        other => panic!("expected an object, got {other:?}"),
    }
}

fn list<'a>(object: &'a Object, key: &str) -> &'a [Value] {
    match object.get(key) {
        Some(Value::List(items)) => items,
        other => panic!("expected `{key}` to be an array, got {other:?}"),
    }
}

fn string(object: &Object, key: &str) -> String {
    match object.get(key) {
        Some(Value::String(s)) => s.clone(),
        other => panic!("expected `{key}` to be a string, got {other:?}"),
    }
}

fn line(object: &Object) -> usize {
    match object.get("sourceLine") {
        Some(Value::Int(n)) => usize::try_from(*n).expect("a non-negative line"),
        other => panic!("expected `sourceLine` to be an integer, got {other:?}"),
    }
}

fn kind(object: &Object) -> StepKind {
    match string(object, "kind").as_str() {
        "stimulus" => StepKind::Stimulus,
        "sensor" => StepKind::Sensor,
        other => panic!("unknown step kind {other}"),
    }
}

/// The case's declarations: parameter types in order (identity parse), then
/// steps in order (a handler that does nothing).
fn definitions(case: &Object) -> Definitions {
    let with_types =
        list(case, "parameterTypes")
            .iter()
            .map(object)
            .fold(Definitions::new(), |defs, t| {
                defs.with_parameter_type(ParameterTypeDefinition {
                    name: string(t, "name"),
                    regexp: string(t, "regexp"),
                    parse: Rc::new(|groups: &[&str]| Value::from(groups[0])),
                    format: None,
                    source_file: string(t, "sourceFile"),
                    source_line: line(t),
                })
            });
    let with_steps = list(case, "steps")
        .iter()
        .map(object)
        .fold(with_types, |defs, s| {
            defs.with_step(StepDefinition {
                expression: string(s, "expression"),
                source_file: string(s, "sourceFile"),
                source_line: line(s),
                handler: Handler::noop(),
                kind: Some(kind(s)),
            })
        });
    // Absent in the cases that are not about comparators (ADR 0023).
    let comparators = match case.get("comparators") {
        Some(Value::List(items)) => items.as_slice(),
        _ => &[],
    };
    comparators.iter().map(object).fold(with_steps, |defs, c| {
        defs.with_comparator(ComparatorRegistration {
            media_type: string(c, "mediaType"),
            compare: Rc::new(|_, _| Ok(None)),
            source_file: string(c, "sourceFile"),
            source_line: line(c),
        })
    })
}

#[test]
fn every_registry_case_builds_or_fails_with_the_exact_message() {
    let paths = case_paths();
    assert!(!paths.is_empty(), "no cases in conformance/registry/cases — the corpus is missing");

    let mut fails = Vec::new();
    for path in &paths {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let text = fs::read_to_string(path).unwrap();
        let parsed = parse_json_value(&text).unwrap_or_else(|| panic!("{name} is not valid JSON"));
        let case = object(&parsed);
        let expected = match case.get("error") {
            Some(Value::Null) => None,
            Some(Value::String(message)) => Some(message.clone()),
            other => panic!("{name}: expected `error` to be null or a string, got {other:?}"),
        };
        let actual = build_registry(&definitions(case))
            .err()
            .map(|error| error.to_string());
        if actual != expected {
            fails.push(format!("{name}:\n  expected {expected:?}\n  actual   {actual:?}"));
        }
    }
    assert!(fails.is_empty(), "registry cases mismatch:\n{}", fails.join("\n"));
}
