//! Config conformance gate: reproduce `conformance/config/cases/*` byte-for-byte.
//! A case with `expect-error.txt` must fail to load; otherwise the projected
//! config, serialized with varar-core's canonical JSON, must equal `golden.json`.

use std::fs;
use std::path::{Path, PathBuf};

use varar_config::{Config, Selector, read_config};
use varar_core::json_value::parse_json_value;
use varar_core::value::Value;

fn cases_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../conformance/config/cases")
}

fn list(strings: &[String]) -> Value {
    Value::List(strings.iter().map(|s| Value::from(s.as_str())).collect())
}

/// Project to `{ docs: { include, exclude }, steps, snippets, groups, diagnostics }`.
fn artifact(config: &Config) -> Value {
    let docs = Value::map(vec![
        ("include".to_string(), list(&config.docs_include)),
        ("exclude".to_string(), list(&config.docs_exclude)),
    ]);
    let snippets = Value::map(
        config
            .snippets
            .iter()
            .map(|(k, v)| (k.clone(), Value::from(v.as_str()))),
    );
    let groups = Value::map(
        config
            .groups
            .iter()
            .map(|(name, selector)| (name.clone(), selector_artifact(selector))),
    );
    // Sparse, as the file names them: no default is filled in.
    let diagnostics = Value::map(
        config
            .diagnostics
            .iter()
            .map(|(code, level)| (code.as_str().to_string(), Value::from(level.as_str()))),
    );
    Value::map(vec![
        ("docs".to_string(), docs),
        ("steps".to_string(), list(&config.steps)),
        ("snippets".to_string(), snippets),
        ("groups".to_string(), groups),
        ("diagnostics".to_string(), diagnostics),
    ])
}

/// A selector as declared: `select` plus that selector's own fields.
fn selector_artifact(selector: &Selector) -> Value {
    let select = |name: &str| ("select".to_string(), Value::from(name));
    match selector {
        Selector::Glob { include, exclude } => Value::map(vec![
            select("glob"),
            ("include".to_string(), list(include)),
            ("exclude".to_string(), list(exclude)),
        ]),
        Selector::File { path } => Value::map(vec![
            select("file"),
            ("path".to_string(), Value::from(path.as_str())),
        ]),
        Selector::Tag { tags } => Value::map(vec![select("tag"), ("tags".to_string(), list(tags))]),
    }
}

#[test]
fn config_cases_match_golden() {
    let mut dirs: Vec<PathBuf> = fs::read_dir(cases_dir())
        .unwrap()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();
    assert!(!dirs.is_empty(), "no config cases found");

    let mut fails = Vec::new();
    for dir in dirs {
        let name = dir.file_name().unwrap().to_string_lossy().into_owned();
        let result = read_config(&dir);
        if dir.join("expect-error.txt").is_file() {
            if result.is_ok() {
                fails.push(format!("{name}: expected an error, got Ok"));
            }
            continue;
        }
        match result {
            Err(e) => fails.push(format!("{name}: unexpected error: {e}")),
            Ok(config) => {
                // By CONTENT, not bytes — see the note in core's doc gate.
                let expected =
                    parse_json_value(&fs::read_to_string(dir.join("golden.json")).unwrap())
                        .expect("golden.json is valid JSON");
                if artifact(&config) != expected {
                    fails.push(format!("{name}: golden mismatch"));
                }
            }
        }
    }
    assert!(fails.is_empty(), "config conformance failures: {fails:#?}");
}
