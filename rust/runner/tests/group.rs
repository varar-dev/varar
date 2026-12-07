//! The shell half of ADR 0020: reading `VARAR_GROUP`, resolving a group's
//! selector against the project, and where a group run's results go. Rust
//! sibling of `group.test.ts`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use varar_config::{Config, Selector};
use varar_core::select::ResolvedSelector;
use varar_runner::{group_from, resolve_group, result_file_path};

fn tmp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("varar-group-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn config(groups: Vec<(&str, Selector)>) -> Config {
    Config {
        groups: groups
            .into_iter()
            .map(|(name, selector)| (name.to_string(), selector))
            .collect::<BTreeMap<_, _>>(),
        ..Config::default()
    }
}

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| v.to_string()).collect()
}

#[test]
fn varar_group_unset_or_empty_picks_no_group() {
    assert_eq!(group_from(None), None);
    assert_eq!(group_from(Some(String::new())), None);
    assert_eq!(group_from(Some("browser".to_string())), Some("browser".to_string()));
}

#[test]
fn an_undeclared_group_names_the_declared_ones() {
    assert_eq!(
        resolve_group(Path::new("/x"), &config(vec![]), "nope", &[]),
        Err("VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)".into())
    );
    let declared = config(vec![
        (
            "sql",
            Selector::Tag {
                tags: strings(&["a"]),
            },
        ),
        (
            "browser",
            Selector::Tag {
                tags: strings(&["b"]),
            },
        ),
    ]);
    assert_eq!(
        resolve_group(Path::new("/x"), &declared, "nope", &[]),
        Err("VARAR_GROUP=nope names no group in varar.config.json (declared: browser, sql)".into())
    );
}

#[test]
fn a_glob_group_selects_only_discovered_oaths_its_globs_match() {
    let root = tmp("glob");
    std::fs::create_dir_all(root.join("varar/sql")).unwrap();
    std::fs::write(root.join("varar/sql/a.md"), "").unwrap();
    std::fs::write(root.join("varar/sql/wip.md"), "").unwrap();
    std::fs::write(root.join("varar/b.md"), "").unwrap();
    let groups = config(vec![(
        "sql",
        Selector::Glob {
            include: strings(&["varar/sql/**"]),
            exclude: Vec::new(),
        },
    )]);
    assert_eq!(
        resolve_group(&root, &groups, "sql", &strings(&["varar/sql/a.md", "varar/b.md"])),
        Ok(ResolvedSelector::Glob {
            oath_paths: strings(&["varar/sql/a.md"])
        })
    );
}

#[test]
fn a_file_group_reads_its_selection_file_and_a_missing_one_is_an_error() {
    let root = tmp("file");
    std::fs::write(root.join("b.select"), "varar/a.md\n").unwrap();
    let groups = config(vec![
        (
            "browser",
            Selector::File {
                path: "b.select".to_string(),
            },
        ),
        (
            "x",
            Selector::File {
                path: "gone.select".to_string(),
            },
        ),
    ]);
    assert_eq!(
        resolve_group(&root, &groups, "browser", &[]),
        Ok(ResolvedSelector::File {
            path: "b.select".to_string(),
            text: "varar/a.md\n".to_string()
        })
    );
    assert_eq!(
        resolve_group(&root, &groups, "x", &[]),
        Err("gone.select: the selection file of group \"x\" does not exist".into())
    );
}

#[test]
fn a_tag_group_is_its_tags() {
    let groups = config(vec![(
        "smoke",
        Selector::Tag {
            tags: strings(&["smoke"]),
        },
    )]);
    assert_eq!(
        resolve_group(Path::new("/x"), &groups, "smoke", &[]),
        Ok(ResolvedSelector::Tag {
            tags: strings(&["smoke"])
        })
    );
}

#[test]
fn a_group_run_writes_its_result_under_varar_group() {
    let root = Path::new("/p");
    assert_eq!(
        result_file_path(root, "varar/a.md", Some("browser")),
        root.join(".varar/browser/varar/a.md.json")
    );
    assert_eq!(result_file_path(root, "varar/a.md", None), root.join(".varar/varar/a.md.json"));
}
