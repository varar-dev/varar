//! `varar-config` — the strict, fail-loud reader for `varar.config.json`.
//!
//! Port of `@varar/config` / Python `var_config`. The canonical shape is
//! `{ docs: { include, exclude }, steps, snippets, groups, diagnostics }`; every key
//! is optional and defaults to empty. A missing file yields the empty config
//! (tools no-op); malformed JSON, wrong types, or unknown keys fail loudly with
//! the file path. Proven by the shared corpus at `conformance/config/cases/`.

use std::collections::BTreeMap;
use std::path::Path;

use varar_core::diagnostics::{DEFAULT_DIAGNOSTIC_LEVELS, DiagnosticLevel, DiagnosticLevels};

const KNOWN_KEYS: &[&str] = &[
    "$schema",
    "docs",
    "steps",
    "snippets",
    "groups",
    "diagnostics",
];
const KNOWN_DOCS_KEYS: &[&str] = &["include", "exclude"];

/// The parsed configuration. All fields default to empty.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Config {
    pub docs_include: Vec<String>,
    pub docs_exclude: Vec<String>,
    pub steps: Vec<String>,
    pub snippets: BTreeMap<String, String>,
    /// Named groups (ADR 0020), each a selector over the planned examples.
    pub groups: BTreeMap<String, Selector>,
    /// The level of each configurable diagnostic, by code. Sparse: a code the
    /// config does not name is absent, and the planner gives it its default.
    pub diagnostics: DiagnosticLevels,
}

/// A group's selector, as declared (ADR 0020). `Glob` has the `docs` shape;
/// `File` names a selection file; `Tag` lists tag names, any one of which
/// selects an example.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Selector {
    Glob {
        include: Vec<String>,
        exclude: Vec<String>,
    },
    File {
        path: String,
    },
    Tag {
        tags: Vec<String>,
    },
}

/// Read `<root>/varar.config.json`. The filesystem edge over [`parse_config`];
/// a missing file yields the empty config (tools no-op, as in every port).
pub fn read_config(root: &Path) -> Result<Config, String> {
    let path = root.join("varar.config.json");
    if !path.is_file() {
        return Ok(Config::default());
    }
    let loc = path.display().to_string();
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{loc}: {e}"))?;
    parse_config(&text, &loc)
}

/// Parse `varar.config.json` TEXT. Pure — no filesystem.
///
/// `source` only labels errors (a path, a URL, `"<memory>"`); nothing is read from
/// it. Splitting this out from [`read_config`] is what lets a caller with the
/// text already in hand — an editor buffer, an in-memory fixture, the LSP —
/// validate it without inventing a file, and mirrors TypeScript's `parseConfig`
/// / Java's `Config.parse`. Any malformed input → `Err(message)` beginning with
/// `source`.
pub fn parse_config(text: &str, source: &str) -> Result<Config, String> {
    let loc = source;
    let data: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("{loc}: invalid JSON: {e}"))?;
    let obj = data
        .as_object()
        .ok_or_else(|| format!("{loc}: top level must be an object"))?;

    let unknown: Vec<&str> = obj
        .keys()
        .map(String::as_str)
        .filter(|k| !KNOWN_KEYS.contains(k))
        .collect();
    if !unknown.is_empty() {
        return Err(format!("{loc}: unknown key(s): {}", unknown.join(", ")));
    }

    let docs = obj.get("docs").cloned().unwrap_or(serde_json::Value::Null);
    let (docs_include, docs_exclude) = if docs.is_null() {
        (Vec::new(), Vec::new())
    } else {
        let docs_obj = docs
            .as_object()
            .ok_or_else(|| format!("{loc}: 'docs' must be an object"))?;
        let unknown_docs: Vec<&str> = docs_obj
            .keys()
            .map(String::as_str)
            .filter(|k| !KNOWN_DOCS_KEYS.contains(k))
            .collect();
        if !unknown_docs.is_empty() {
            return Err(format!("{loc}: unknown docs key(s): {}", unknown_docs.join(", ")));
        }
        (
            string_array(docs_obj.get("include"), "docs.include", &loc)?,
            string_array(docs_obj.get("exclude"), "docs.exclude", &loc)?,
        )
    };

    Ok(Config {
        docs_include,
        docs_exclude,
        steps: string_array(obj.get("steps"), "steps", &loc)?,
        snippets: string_map(obj.get("snippets"), &loc)?,
        groups: parse_groups(obj.get("groups"), loc)?,
        diagnostics: parse_diagnostics(obj.get("diagnostics"), loc)?,
    })
}

/// `diagnostics` maps a configurable diagnostic's code to its level. A code
/// that is not configurable, or a level that is not one of the three, fails:
/// a typo here would otherwise leave the default in force unnoticed.
fn parse_diagnostics(
    value: Option<&serde_json::Value>,
    loc: &str,
) -> Result<DiagnosticLevels, String> {
    let entries = match value {
        None | Some(serde_json::Value::Null) => return Ok(DiagnosticLevels::default()),
        Some(serde_json::Value::Object(entries)) => entries,
        Some(_) => return Err(format!("{loc}: \"diagnostics\" must be an object")),
    };
    let mut levels = DiagnosticLevels::default();
    for (name, raw) in entries {
        let Some((code, _)) = DEFAULT_DIAGNOSTIC_LEVELS
            .iter()
            .find(|(code, _)| code.as_str() == name)
        else {
            let known: Vec<&str> = DEFAULT_DIAGNOSTIC_LEVELS
                .iter()
                .map(|(code, _)| code.as_str())
                .collect();
            return Err(format!(
                "{loc}: unknown key \"diagnostics.{name}\" (known: {})",
                known.join(", ")
            ));
        };
        let Some(level) = raw.as_str().and_then(DiagnosticLevel::parse) else {
            let all: Vec<&str> = DiagnosticLevel::ALL.iter().map(|l| l.as_str()).collect();
            return Err(format!("{loc}: \"diagnostics.{name}\" must be one of {}", all.join(", ")));
        };
        levels = levels
            .with(*code, level)
            .map_err(|e| format!("{loc}: {e}"))?;
    }
    Ok(levels)
}

/// A group name and a tag name share one spelling (ADR 0020):
/// `^[a-z0-9][a-z0-9-]*$`.
fn is_name(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_lowercase() || c.is_ascii_digit() => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

const NAME_RULE: &str =
    "must be lower-case letters, digits and hyphens, not starting with a hyphen";

fn parse_groups(
    value: Option<&serde_json::Value>,
    loc: &str,
) -> Result<BTreeMap<String, Selector>, String> {
    let entries = match value {
        None | Some(serde_json::Value::Null) => return Ok(BTreeMap::new()),
        Some(serde_json::Value::Object(entries)) => entries,
        Some(_) => return Err(format!("{loc}: 'groups' must be an object")),
    };
    entries
        .iter()
        .map(|(name, raw)| Ok((name.clone(), parse_selector(name, raw, loc)?)))
        .collect()
}

fn parse_selector(name: &str, raw: &serde_json::Value, loc: &str) -> Result<Selector, String> {
    if !is_name(name) {
        return Err(format!("{loc}: group name \"{name}\" {NAME_RULE}"));
    }
    let at = format!("groups.{name}");
    let obj = raw
        .as_object()
        .ok_or_else(|| format!("{loc}: '{at}' must be an object"))?;
    let (select, known): (&str, &[&str]) =
        match obj.get("select").and_then(serde_json::Value::as_str) {
            Some("glob") => ("glob", &["select", "include", "exclude"]),
            Some("file") => ("file", &["select", "path"]),
            Some("tag") => ("tag", &["select", "tags"]),
            _ => {
                return Err(format!("{loc}: '{at}.select' must be one of glob, file, tag"));
            }
        };
    if let Some(key) = obj.keys().find(|k| !known.contains(&k.as_str())) {
        return Err(format!(
            "{loc}: unknown key '{at}.{key}' (known for {select}: {})",
            known[1..].join(", ")
        ));
    }
    let present = |key: &str| obj.get(key).is_some_and(|v| !v.is_null());
    match select {
        "glob" => {
            if !present("include") {
                return Err(format!("{loc}: '{at}.include' is required"));
            }
            Ok(Selector::Glob {
                include: string_array(obj.get("include"), &format!("{at}.include"), &loc)?,
                exclude: string_array(obj.get("exclude"), &format!("{at}.exclude"), &loc)?,
            })
        }
        "file" => match obj.get("path").and_then(serde_json::Value::as_str) {
            Some(path) if !path.is_empty() => Ok(Selector::File {
                path: path.to_string(),
            }),
            _ => Err(format!("{loc}: '{at}.path' must be a non-empty string")),
        },
        _ => {
            if !present("tags") {
                return Err(format!("{loc}: '{at}.tags' is required"));
            }
            let tags = string_array(obj.get("tags"), &format!("{at}.tags"), &loc)?;
            if let Some(tag) = tags.iter().find(|t| !is_name(t)) {
                return Err(format!("{loc}: tag \"{tag}\" in '{at}.tags' {NAME_RULE}"));
            }
            Ok(Selector::Tag { tags })
        }
    }
}

fn string_array(
    value: Option<&serde_json::Value>,
    key: &str,
    loc: &impl std::fmt::Display,
) -> Result<Vec<String>, String> {
    match value {
        None | Some(serde_json::Value::Null) => Ok(Vec::new()),
        Some(serde_json::Value::Array(items)) => items
            .iter()
            .map(|v| {
                v.as_str()
                    .map(str::to_string)
                    .ok_or_else(|| format!("{loc}: '{key}' must be an array of strings"))
            })
            .collect(),
        Some(_) => Err(format!("{loc}: '{key}' must be an array of strings")),
    }
}

fn string_map(
    value: Option<&serde_json::Value>,
    loc: &impl std::fmt::Display,
) -> Result<BTreeMap<String, String>, String> {
    match value {
        None | Some(serde_json::Value::Null) => Ok(BTreeMap::new()),
        Some(serde_json::Value::Object(entries)) => entries
            .iter()
            .map(|(k, v)| {
                v.as_str()
                    .map(|s| (k.clone(), s.to_string()))
                    .ok_or_else(|| format!("{loc}: 'snippets' must be an object of strings"))
            })
            .collect(),
        Some(_) => Err(format!("{loc}: 'snippets' must be an object of strings")),
    }
}
