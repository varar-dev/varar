//! Which steps can possibly match a sentence, answered from the words in it —
//! port of `step-index.ts`. Without this every step's regex runs against every
//! sentence, and matching a project costs sentences × steps; with it, a
//! sentence only pays for the steps that share a word with it
//! (varar-dev/varar#130).
//!
//! It is an optimisation and nothing else: the candidates it returns are a
//! superset of the steps that match, in registration order, so the matcher
//! finds exactly the hits it would find by trying them all.

use crate::expression::{CompiledExpression, unescape};
use crate::registry::StepRegistration;
use cucumber_expressions::Expression;
use cucumber_expressions::ast::SingleExpression;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::LazyLock;

/// What the matcher needs from a step expression, derived once when the step is
/// registered rather than once per sentence it is tried against.
#[derive(Clone, Debug)]
pub struct StepScan {
    /// The expression's regex without its `^…$` anchors, so it finds the
    /// expression anywhere in a sentence.
    pub regex: Regex,
    /// Words every sentence matching this expression must contain as whole
    /// words — see [`keywords_of`]. Empty when the expression guarantees none.
    pub keywords: Vec<String>,
}

/// Step positions (indexes into the registry's `steps`) by keyword.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StepIndex {
    /// Each step filed under the one keyword of its expression that fewest
    /// other steps share.
    pub by_keyword: HashMap<String, Vec<usize>>,
    /// Steps whose expression guarantees no word — always candidates.
    pub unindexed: Vec<usize>,
}

static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[\p{L}\p{N}_]+").unwrap());

/// Derives the [`StepScan`] of a compiled expression.
pub fn step_scan(compiled: &CompiledExpression) -> Result<StepScan, regex::Error> {
    // The compiled regex is anchored (`^…$`); strip the anchors to scan for
    // the expression inside a longer sentence.
    let anchored = compiled.regexp_source();
    let unanchored = anchored.strip_prefix('^').unwrap_or(anchored);
    let unanchored = unanchored.strip_suffix('$').unwrap_or(unanchored);
    Ok(StepScan {
        regex: Regex::new(unanchored)?,
        keywords: keywords_of(compiled.source()),
    })
}

/// The words of an expression's literal text that any matching sentence must
/// contain *as whole words*, so that looking a sentence's own words up finds
/// the expression.
///
/// Only top-level text counts: an optional `(s)` may be absent, an alternation
/// `a/b` is one of several. And only a word with literal text on both sides of
/// it: the neighbours are then part of every match, so the word is delimited
/// in the sentence exactly as it is in the expression. A word at either end of
/// a literal run touches a parameter, a group, or the edge of the match, and
/// can be glued to more word characters there — `{int}kg` matches inside
/// `5kg`, and `log in` matches inside `blog in`. Such an expression is still
/// found, through another of its words or by being tried against every
/// sentence. (The TypeScript port also skips words beside a lone surrogate; a
/// Rust string cannot hold one.)
pub fn keywords_of(expression: &str) -> Vec<String> {
    let Ok(parsed) = Expression::parse(expression) else {
        return Vec::new();
    };
    let mut keywords: Vec<String> = Vec::new();
    let mut run = String::new();
    let mut flush = |run: &mut String| {
        for m in WORD.find_iter(run) {
            if m.start() == 0 || m.end() == run.len() {
                continue;
            }
            if !keywords.iter().any(|k| k == m.as_str()) {
                keywords.push(m.as_str().to_string());
            }
        }
        run.clear();
    };
    for node in &parsed.0 {
        match node {
            // The literal as it must appear in a sentence (escapes resolved) —
            // the same text the expression's regex is built from.
            SingleExpression::Text(text) => run.push_str(&unescape(text.fragment())),
            SingleExpression::Whitespaces(ws) => run.push_str(ws.fragment()),
            _ => flush(&mut run),
        }
    }
    flush(&mut run);
    keywords
}

/// Builds the index over `steps` (a registry's steps, in registration order).
pub fn create_step_index(steps: &[Rc<StepRegistration>]) -> StepIndex {
    let mut frequency: HashMap<&str, usize> = HashMap::new();
    for step in steps {
        for keyword in &step.scan.keywords {
            *frequency.entry(keyword).or_default() += 1;
        }
    }
    let mut by_keyword: HashMap<String, Vec<usize>> = HashMap::new();
    let mut unindexed = Vec::new();
    for (position, step) in steps.iter().enumerate() {
        // File the step under its rarest keyword (the first of them on a tie),
        // so a common word like `the` does not make it a candidate for every
        // sentence.
        let mut rarest: Option<&str> = None;
        for keyword in &step.scan.keywords {
            if rarest.is_none_or(|r| frequency[keyword.as_str()] < frequency[r]) {
                rarest = Some(keyword);
            }
        }
        match rarest {
            Some(keyword) => by_keyword
                .entry(keyword.to_string())
                .or_default()
                .push(position),
            None => unindexed.push(position),
        }
    }
    StepIndex {
        by_keyword,
        unindexed,
    }
}

/// Positions of the steps worth trying against `sentence`, in registration
/// order — the order the matcher reports hits in, which decides how ties read
/// in an ambiguity diagnostic.
pub fn candidate_steps(
    index: &StepIndex,
    steps: &[Rc<StepRegistration>],
    sentence: &str,
) -> Vec<usize> {
    let words: HashSet<&str> = WORD.find_iter(sentence).map(|m| m.as_str()).collect();
    let mut candidates = index.unindexed.clone();
    for word in &words {
        for &position in index.by_keyword.get(*word).map_or(&[][..], Vec::as_slice) {
            // Filed under one keyword, but a match needs all of them.
            let keywords = &steps[position].scan.keywords;
            if keywords.iter().all(|k| words.contains(k.as_str())) {
                candidates.push(position);
            }
        }
    }
    candidates.sort_unstable();
    candidates
}
