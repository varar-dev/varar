//! The selection conformance corpus (`conformance/selection/`): the pure
//! selectors of ADR 0020, shared by every port. A case with a `null` error must
//! select exactly `selected` (`oathPath<TAB>key`, in input order); otherwise it
//! must fail with exactly `error` — see `conformance/selection/README.md`.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use varar_core::json_value::parse_json_value;
use varar_core::select::{ResolvedSelector, SelectableExample, select_examples};
use varar_core::value::Value;

type Object = BTreeMap<String, Value>;

fn case_paths() -> Vec<PathBuf> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../conformance/selection/cases");
    let mut paths: Vec<PathBuf> = fs::read_dir(&dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    paths.sort();
    paths
}

fn object(value: &Value) -> &Object {
    match value {
        Value::Map(map) => map,
        other => panic!("expected an object, got {other:?}"),
    }
}

fn string(object: &Object, key: &str) -> String {
    match object.get(key) {
        Some(Value::String(s)) => s.clone(),
        other => panic!("expected `{key}` to be a string, got {other:?}"),
    }
}

fn strings(object: &Object, key: &str) -> Vec<String> {
    match object.get(key) {
        Some(Value::List(items)) => items
            .iter()
            .map(|item| match item {
                Value::String(s) => s.clone(),
                other => panic!("expected `{key}` to hold strings, got {other:?}"),
            })
            .collect(),
        other => panic!("expected `{key}` to be an array, got {other:?}"),
    }
}

fn example(value: &Value) -> SelectableExample {
    let o = object(value);
    SelectableExample {
        oath_path: string(o, "oathPath"),
        key: string(o, "key"),
        tags: strings(o, "tags"),
    }
}

fn selector(value: &Value) -> ResolvedSelector {
    let o = object(value);
    match string(o, "select").as_str() {
        "glob" => ResolvedSelector::Glob {
            oath_paths: strings(o, "oathPaths"),
        },
        "file" => ResolvedSelector::File {
            path: string(o, "path"),
            text: string(o, "text"),
        },
        "tag" => ResolvedSelector::Tag {
            tags: strings(o, "tags"),
        },
        other => panic!("unknown select {other:?}"),
    }
}

#[test]
fn selection_cases_hold() {
    let paths = case_paths();
    assert!(!paths.is_empty(), "no selection cases found");
    let mut fails = Vec::new();
    for path in paths {
        let name = path.file_name().unwrap().to_string_lossy().into_owned();
        let case = parse_json_value(&fs::read_to_string(&path).unwrap())
            .unwrap_or_else(|| panic!("{name}: invalid JSON"));
        let case = object(&case);
        let examples: Vec<SelectableExample> = match case.get("examples") {
            Some(Value::List(items)) => items.iter().map(example).collect(),
            other => panic!("{name}: expected `examples` to be an array, got {other:?}"),
        };
        let result = select_examples(&selector(&case["selector"]), &examples);
        match (case.get("error"), result) {
            (Some(Value::Null), Ok(picked)) => {
                let picked: Vec<String> = picked
                    .iter()
                    .map(|ex| format!("{}\t{}", ex.oath_path, ex.key))
                    .collect();
                let expected = strings(case, "selected");
                if picked != expected {
                    fails.push(format!("{name}: selected {picked:?}, expected {expected:?}"));
                }
            }
            (Some(Value::Null), Err(e)) => fails.push(format!("{name}: unexpected error: {e}")),
            (Some(Value::String(expected)), Err(e)) => {
                if &e.message != expected {
                    fails.push(format!("{name}: error {:?}, expected {expected:?}", e.message));
                }
            }
            (Some(Value::String(_)), Ok(_)) => fails.push(format!("{name}: expected an error")),
            (other, _) => panic!("{name}: expected `error` to be null or a string, got {other:?}"),
        }
    }
    assert!(fails.is_empty(), "selection conformance failures: {fails:#?}");
}
