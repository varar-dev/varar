//! Selectors (ADR 0020): what a group is made of. Each is a pure function from
//! the project's planned examples to a subset of them. The shell does the
//! reading — the config, the selection file's text, the oath paths a glob
//! matches, `VARAR_GROUP` — and passes the results in.
//!
//! Port of TypeScript's `select.ts`; held to `conformance/selection/cases/`.

use std::collections::HashSet;

/// An example as a selector sees it: the oath it is in (project-relative,
/// forward slashes — the same spelling `varar.lock` uses), its key, its tags.
/// Implement it on whatever the caller plans, so the selection hands back the
/// caller's own examples.
pub trait Selectable {
    fn oath_path(&self) -> &str;
    fn key(&self) -> &str;
    fn tags(&self) -> &[String];
}

/// The plain [`Selectable`]: just the three things a selector looks at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelectableExample {
    pub oath_path: String,
    pub key: String,
    pub tags: Vec<String>,
}

impl Selectable for SelectableExample {
    fn oath_path(&self) -> &str {
        &self.oath_path
    }
    fn key(&self) -> &str {
        &self.key
    }
    fn tags(&self) -> &[String] {
        &self.tags
    }
}

/// A selector with everything outside the core already read:
/// - `Glob`: the oath paths its include/exclude globs match, resolved the way
///   `docs` is resolved;
/// - `File`: the selection file's path (for messages) and its text;
/// - `Tag`: the tag names, any one of which selects an example.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolvedSelector {
    Glob { oath_paths: Vec<String> },
    File { path: String, text: String },
    Tag { tags: Vec<String> },
}

/// A selection file line that selects nothing (ADR 0020 §3): the selection
/// must never shrink quietly, so the group fails instead. One error carries
/// every such line, one per message line, in file order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SelectionError {
    pub message: String,
}

impl std::fmt::Display for SelectionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for SelectionError {}

/// The examples a selector picks, in the order given.
pub fn select_examples<'a, E: Selectable>(
    selector: &ResolvedSelector,
    examples: &'a [E],
) -> Result<Vec<&'a E>, SelectionError> {
    match selector {
        ResolvedSelector::Glob { oath_paths } => {
            let paths: HashSet<&str> = oath_paths.iter().map(String::as_str).collect();
            Ok(examples
                .iter()
                .filter(|ex| paths.contains(ex.oath_path()))
                .collect())
        }
        ResolvedSelector::Tag { tags } => {
            let tags: HashSet<&str> = tags.iter().map(String::as_str).collect();
            Ok(examples
                .iter()
                .filter(|ex| ex.tags().iter().any(|t| tags.contains(t.as_str())))
                .collect())
        }
        ResolvedSelector::File { path, text } => select_by_file(path, text, examples),
    }
}

/// A selection file has the lines of `varar.lock` (ADR 0017), without its
/// header: `path<TAB>key` selects that example, a path alone the whole oath.
/// Blank lines and `#` lines are ignored; order and duplicates don't matter.
fn select_by_file<'a, E: Selectable>(
    file: &str,
    text: &str,
    examples: &'a [E],
) -> Result<Vec<&'a E>, SelectionError> {
    let mut whole_oaths: HashSet<&str> = HashSet::new();
    let mut keys: HashSet<(&str, &str)> = HashSet::new();
    let mut errors: Vec<String> = Vec::new();
    for (i, raw) in text.split('\n').enumerate() {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if line.trim().is_empty() || line.starts_with('#') {
            continue;
        }
        let at = format!("{file}:{}", i + 1);
        match line.split_once('\t') {
            None => {
                if !examples.iter().any(|ex| ex.oath_path() == line) {
                    errors.push(format!("{at}: no example is in {line}"));
                }
                whole_oaths.insert(line);
            }
            Some((path, key)) => {
                if !examples
                    .iter()
                    .any(|ex| ex.oath_path() == path && ex.key() == key)
                {
                    errors.push(format!("{at}: no example in {path} has the key \"{key}\""));
                }
                keys.insert((path, key));
            }
        }
    }
    if !errors.is_empty() {
        return Err(SelectionError {
            message: errors.join("\n"),
        });
    }
    Ok(examples
        .iter()
        .filter(|ex| {
            whole_oaths.contains(ex.oath_path()) || keys.contains(&(ex.oath_path(), ex.key()))
        })
        .collect())
}
