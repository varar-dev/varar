//! Oath discovery: the shared glob→regex semantics (matching the Python/Ruby
//! runners byte-for-byte on `**`, `*`, `?`), recursive file walk, include/exclude.

use regex::Regex;
use std::path::{Path, PathBuf};
use varar_config::Config;

/// Translate a glob (`/**/`, `/**`, `**/`, `**`, `*`, `?`) to an anchored regex.
/// Port of `varar_runner.discovery._glob_to_regex`.
pub fn glob_to_regex(pattern: &str) -> Regex {
    let chars: Vec<char> = pattern.chars().collect();
    let n = chars.len();
    let starts = |i: usize, pat: &str| {
        pat.chars()
            .enumerate()
            .all(|(k, pc)| chars.get(i + k) == Some(&pc))
    };

    let mut out = String::from("^");
    let mut i = 0;
    while i < n {
        if chars[i] == '/' && starts(i, "/**/") {
            out.push_str("/(?:.+/)?");
            i += 4;
        } else if chars[i] == '/' && starts(i, "/**") && i + 3 == n {
            out.push_str("(?:/.*)?");
            i += 3;
        } else if chars[i] == '*' && starts(i, "**/") {
            out.push_str("(?:.*/)?");
            i += 3;
        } else if chars[i] == '*' && starts(i, "**") {
            out.push_str(".*");
            i += 2;
        } else if chars[i] == '*' {
            out.push_str("[^/]*");
            i += 1;
        } else if chars[i] == '?' {
            out.push_str("[^/]");
            i += 1;
        } else {
            out.push_str(&regex::escape(&chars[i].to_string()));
            i += 1;
        }
    }
    out.push('$');
    Regex::new(&out).expect("valid glob regex")
}

fn matches_any(rel: &str, globs: &[String]) -> bool {
    globs.iter().any(|g| glob_to_regex(g).is_match(rel))
}

/// The path relative to `root`, forward-slashed. Falls back to the file name
/// when `path` is not under `root`.
fn rel_posix(path: &Path, root: &Path) -> String {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.components()
        .map(|c| c.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

/// Returns the literal directory prefix of a glob — the path segment up to the
/// last `/` before the first wildcard (`*` or `?`). Used to prune subtrees that
/// cannot possibly match.
///
/// Examples:
/// - `"README.md"`        → `""`          (literal file at root; no dir prefix)
/// - `"docs/loop.md"`     → `"docs"`
/// - `"src/**/*.md"`      → `"src"`
/// - `"a/b/c/*.md"`       → `"a/b/c"`
/// - `"**/*.md"`          → `""`          (starts with wildcard; no literal dir)
fn glob_literal_dir(glob: &str) -> &str {
    let wild = glob.find(['*', '?']).unwrap_or(glob.len());
    match glob[..wild].rfind('/') {
        Some(pos) => &glob[..pos],
        None => "",
    }
}

/// Returns `true` if any file under directory `dir_rel` (relative to root)
/// could potentially match one of the `include` globs.
///
/// A directory is prunable when every include glob is anchored to a different
/// part of the tree — e.g. `docs/loop.md` cannot match anything under `target/`.
/// A glob whose first segment is a wildcard (`**/*.md`, `docs*/x.md`) can match
/// at depth and never prunes.
fn dir_could_match_include(dir_rel: &str, include: &[String]) -> bool {
    include.iter().any(|g| {
        let lit = glob_literal_dir(g);
        if lit.is_empty() {
            // No literal directory prefix. A glob with no `/` and no `**` can
            // only match files sitting directly at the root ("README.md",
            // "*.md"), so every subdirectory is prunable. Anything else — a
            // wildcard first segment ("docs*/*.md") or a `**` — may still match
            // arbitrarily deep, so keep walking.
            g.contains('/') || g.contains("**")
        } else {
            // lit is something like "docs" or "src/components".
            // Keep if dir_rel is heading toward lit, is lit, or is already inside lit.
            lit == dir_rel
                || lit.starts_with(&format!("{dir_rel}/")) // target is deeper
                || dir_rel.starts_with(&format!("{lit}/")) // we're inside target
        }
    })
}

/// Returns `true` if the directory at `dir_rel` is excluded *in its entirety*.
///
/// Pruning a subtree is only safe when the glob excludes everything under it,
/// at any depth — so both a shallow probe (`dir_rel/x`) and a deeper one
/// (`dir_rel/x/y`) must match. `skip/**` excludes the whole subtree and is
/// prunable; `skip/*` only excludes that directory's own files, so its nested
/// oaths must still be discovered.
fn dir_is_excluded(dir_rel: &str, exclude: &[String]) -> bool {
    let shallow = format!("{dir_rel}/x");
    let deep = format!("{dir_rel}/x/y");
    exclude.iter().any(|g| {
        let re = glob_to_regex(g);
        re.is_match(&shallow) && re.is_match(&deep)
    })
}

fn walk(dir: &Path, root: &Path, include: &[String], exclude: &[String], out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let child_rel = rel_posix(&path, root);
            if dir_could_match_include(&child_rel, include) && !dir_is_excluded(&child_rel, exclude)
            {
                walk(&path, root, include, exclude, out);
            }
        } else if path.is_file() {
            out.push(path);
        }
    }
}

/// True iff `path` (relative to `root`) matches an include glob and no exclude.
pub fn match_oath(path: &Path, include: &[String], exclude: &[String], root: &Path) -> bool {
    let rel = rel_posix(path, root);
    matches_any(&rel, include) && !matches_any(&rel, exclude)
}

/// Files under `root` matching any `docs.include` glob and no `docs.exclude`,
/// sorted.
pub fn find_oaths(config: &Config, root: &Path) -> Vec<PathBuf> {
    find_files(root, &config.docs_include, &config.docs_exclude)
}

/// Files under `root` matching any `include` glob and no `exclude`, sorted —
/// the one glob resolution `docs` and a glob group (ADR 0020) share.
pub fn find_files(root: &Path, include: &[String], exclude: &[String]) -> Vec<PathBuf> {
    if include.is_empty() {
        return Vec::new();
    }
    let mut files = Vec::new();
    walk(root, root, include, exclude, &mut files);
    let mut kept: Vec<PathBuf> = files
        .into_iter()
        .filter(|p| match_oath(p, include, exclude, root))
        .collect();
    kept.sort();
    kept
}

/// `path` relative to `root`, forward-slashed: an oath's identity (ADR 0016).
pub fn oath_path(path: &Path, root: &Path) -> String {
    rel_posix(path, root)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn tmp(suffix: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("varar-discovery-{}-{suffix}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// `walk` itself must not collect files from a directory that the literal
    /// include prefix excludes.  The integration-level `find_oaths` tests only
    /// verify the final output; a post-walk filter would hide a missing prune
    /// there.  This test calls `walk` directly so there is no filter to rescue
    /// a bad walk.
    #[test]
    fn walk_skips_dir_outside_literal_include_prefix() {
        let root = tmp("walk-prune");
        std::fs::write(root.join("README.md"), "x").unwrap();
        std::fs::create_dir_all(root.join("docs")).unwrap();
        std::fs::write(root.join("docs/loop.md"), "x").unwrap();
        std::fs::create_dir_all(root.join("target/debug")).unwrap();
        std::fs::write(root.join("target/debug/not_a_doc.md"), "x").unwrap();

        let include = vec!["README.md".to_string(), "docs/loop.md".to_string()];
        let exclude: Vec<String> = vec![];
        let mut out = Vec::new();
        walk(&root, &root, &include, &exclude, &mut out);

        assert!(
            !out.iter().any(|p| p.ends_with("not_a_doc.md")),
            "walk should not have entered target/: {out:?}"
        );
        assert_eq!(out.len(), 2, "expected README.md + docs/loop.md, got {out:?}");
    }

    /// `skip/*` excludes only that directory's own files, so `skip/nested/`
    /// must still be walked — pruning the whole subtree would silently drop
    /// oaths the config never excluded.
    #[test]
    fn walk_keeps_dir_whose_exclude_covers_only_its_own_files() {
        let root = tmp("walk-shallow-excl");
        std::fs::create_dir_all(root.join("skip/nested")).unwrap();
        std::fs::write(root.join("skip/top.md"), "x").unwrap();
        std::fs::write(root.join("skip/nested/deep.md"), "x").unwrap();

        let include = vec!["**/*.md".to_string()];
        let exclude = vec!["skip/*".to_string()];
        let mut out = Vec::new();
        walk(&root, &root, &include, &exclude, &mut out);

        assert!(
            out.iter().any(|p| p.ends_with("deep.md")),
            "walk should have entered skip/nested/: {out:?}"
        );
    }

    /// A wildcard in the glob's first segment leaves no literal directory
    /// prefix, but the glob still matches inside subdirectories.
    #[test]
    fn walk_keeps_dir_matching_wildcard_first_segment() {
        let root = tmp("walk-wild-seg");
        std::fs::create_dir_all(root.join("docs1")).unwrap();
        std::fs::write(root.join("docs1/a.md"), "x").unwrap();

        let include = vec!["docs*/*.md".to_string()];
        let exclude: Vec<String> = vec![];
        let mut out = Vec::new();
        walk(&root, &root, &include, &exclude, &mut out);

        assert!(
            out.iter().any(|p| p.ends_with("a.md")),
            "walk should have entered docs1/: {out:?}"
        );
    }

    /// Same guarantee for exclude-based pruning.
    #[test]
    fn walk_skips_excluded_dir() {
        let root = tmp("walk-excl");
        std::fs::write(root.join("good.md"), "x").unwrap();
        std::fs::create_dir_all(root.join("skip/nested")).unwrap();
        std::fs::write(root.join("skip/nested/bad.md"), "x").unwrap();

        let include = vec!["**/*.md".to_string()];
        let exclude = vec!["skip/**".to_string()];
        let mut out = Vec::new();
        walk(&root, &root, &include, &exclude, &mut out);

        assert!(
            !out.iter().any(|p| p.ends_with("bad.md")),
            "walk should not have entered skip/: {out:?}"
        );
        assert_eq!(out.len(), 1, "expected only good.md, got {out:?}");
    }
}
