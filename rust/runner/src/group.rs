//! The shell half of ADR 0020: which group this run picked, and its selector
//! with everything outside the core already read. The core's
//! [`varar_core::select::select_examples`] does the picking. Port of
//! `group.ts` in `@varar/runner`.

use std::collections::HashSet;
use std::path::Path;

use varar_config::{Config, Selector};
use varar_core::select::ResolvedSelector;

use crate::discovery::{find_files, oath_path};

/// The group `VARAR_GROUP` names, or `None` when it is unset or empty — then
/// every example runs.
pub fn group_from_env() -> Option<String> {
    group_from(std::env::var("VARAR_GROUP").ok())
}

/// The group a `VARAR_GROUP` value names: `None` for an unset or empty one.
pub fn group_from(value: Option<String>) -> Option<String> {
    value.filter(|group| !group.is_empty())
}

/// A run that picks a group the config does not declare must fail before any
/// example runs — never fall back to running everything, or nothing.
pub fn unknown_group_message(group: &str, declared: &[&str]) -> String {
    let mut names = declared.to_vec();
    names.sort_unstable();
    let declared = if names.is_empty() {
        " (it declares no groups)".to_string()
    } else {
        format!(" (declared: {})", names.join(", "))
    };
    format!("VARAR_GROUP={group} names no group in varar.config.json{declared}")
}

/// The selector of `group`, resolved against the project at `root`:
/// - glob: the discovered oaths its globs match, as `docs` is matched;
/// - file: the selection file's text;
/// - tag: the tags.
///
/// `oath_paths` are the discovered oaths (POSIX, relative to `root`): a glob
/// never selects an oath `docs` does not discover. `Err` for an undeclared
/// group or a missing selection file.
pub fn resolve_group(
    root: &Path,
    config: &Config,
    group: &str,
    oath_paths: &[String],
) -> Result<ResolvedSelector, String> {
    let Some(selector) = config.groups.get(group) else {
        let declared: Vec<&str> = config.groups.keys().map(String::as_str).collect();
        return Err(unknown_group_message(group, &declared));
    };
    match selector {
        Selector::Glob { include, exclude } => {
            let discovered: HashSet<&str> = oath_paths.iter().map(String::as_str).collect();
            let matched = find_files(root, include, exclude)
                .iter()
                .map(|abs| oath_path(abs, root))
                .filter(|p| discovered.contains(p.as_str()))
                .collect();
            Ok(ResolvedSelector::Glob {
                oath_paths: matched,
            })
        }
        Selector::File { path } => {
            let abs = root.join(path);
            if !abs.is_file() {
                return Err(format!(
                    "{path}: the selection file of group \"{group}\" does not exist"
                ));
            }
            let text = std::fs::read_to_string(&abs).map_err(|e| format!("{path}: {e}"))?;
            Ok(ResolvedSelector::File {
                path: path.clone(),
                text,
            })
        }
        Selector::Tag { tags } => Ok(ResolvedSelector::Tag { tags: tags.clone() }),
    }
}
