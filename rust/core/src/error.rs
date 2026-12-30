//! The error model: the Rust replacement for Java varar-core's typed exception
//! hierarchy (`CellMismatchException`,
//! `ReturnShapeException`, `UnexpectedPassException`, author `AssertionError`).
//! `Result`/panic-catch replace throw; `instanceof` dispatch becomes `match`.

use crate::cell_diff::CellMismatch;
use crate::result::AnchorRange;
use std::any::Any;

/// A handler-signalled failure (author `Err(...)` or a caught panic) — the
/// analog of an arbitrary thrown `RuntimeException`/`AssertionError`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HandlerError {
    pub message: String,
}

impl HandlerError {
    pub fn new(message: impl Into<String>) -> HandlerError {
        HandlerError {
            message: message.into(),
        }
    }

    /// Extracts a message from a `catch_unwind` panic payload (`&str`/`String`,
    /// else a generic fallback).
    pub fn from_panic(payload: Box<dyn Any + Send>) -> HandlerError {
        let message = if let Some(s) = payload.downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = payload.downcast_ref::<String>() {
            s.clone()
        } else {
            "handler panicked".to_string()
        };
        HandlerError { message }
    }
}

/// A step failure verdict — the closed union replacing the exception hierarchy.
#[derive(Clone, Debug, PartialEq)]
pub enum StepError {
    /// One or more compared cells differ — an inline capture, a table cell, a
    /// header-bound row's cell, or a doc string (only the failing cells).
    CellMismatch(Vec<CellMismatch>),
    /// Wrong return type/shape — an author mistake, not a value diff.
    ReturnShape(String),
    /// The project's comparator wiring is wrong (ADR 0023): none registered
    /// for the media type, or an image that is not a file in the project. An
    /// author mistake, not a difference between two images.
    Comparator(String),
    /// An `error`-fenced example ran without failing.
    UnexpectedPass,
    /// An author-signalled failure (`Err`) or a caught panic.
    Handler(HandlerError),
    /// The example's steps passed, but releasing its state failed (ADR 0021).
    /// The errors are in [`StepFailure::release_failures`]; this failure has no
    /// step and no location.
    Release,
}

impl StepError {
    /// The human-readable message (`getMessage()` parity).
    pub fn message(&self) -> String {
        match self {
            StepError::CellMismatch(cells) => cells
                .iter()
                .map(CellMismatch::message)
                .collect::<Vec<_>>()
                .join("; "),
            StepError::ReturnShape(msg) | StepError::Comparator(msg) => msg.clone(),
            StepError::UnexpectedPass => "expected the example to fail, but it passed".to_string(),
            StepError::Handler(e) => e.message.clone(),
            StepError::Release => "releasing the example's state failed".to_string(),
        }
    }

    /// The failing cells of a [`StepError::CellMismatch`], else `None`
    /// (`isCellMismatchException` parity).
    pub fn as_cell_mismatch(&self) -> Option<&[CellMismatch]> {
        match self {
            StepError::CellMismatch(cells) => Some(cells),
            _ => None,
        }
    }
}

/// Where a failure points in the `.md` — the structural replacement for Java's
/// synthetic `StackTraceElement` injection. `line` is the anchor's start line
/// (all a rendered stack frame can show); `anchor` is its full offset range, so
/// a renderer can underline the failing step instead of its whole line.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FailureLocation {
    pub label: String,
    pub path: String,
    pub line: usize,
    pub anchor: AnchorRange,
}

/// A caught step failure plus its (optional) source location.
#[derive(Clone, Debug, PartialEq)]
pub struct StepFailure {
    pub error: StepError,
    pub location: Option<FailureLocation>,
    /// Errors raised while releasing the example's state (ADR 0021), in the
    /// order they happened: reported IN ADDITION to `error`, never instead of
    /// it. When the steps passed and only release failed, `error` is
    /// [`StepError::Release`]. Empty when release raised nothing.
    pub release_failures: Vec<HandlerError>,
}

impl StepFailure {
    /// A failure with no attached location (fallback-line path).
    pub fn bare(error: StepError) -> StepFailure {
        StepFailure {
            error,
            location: None,
            release_failures: Vec::new(),
        }
    }

    /// Whether the example's steps passed and only releasing its state failed.
    pub fn is_release_only(&self) -> bool {
        matches!(self.error, StepError::Release)
    }
}

/// `message`, then each release error on a line of its own — how an adapter
/// that can show only one error reports the release errors beside the
/// example's own failure (ADR 0021 §4). Unchanged when there are none.
pub fn with_release_failures(message: String, release_failures: &[HandlerError]) -> String {
    if release_failures.is_empty() {
        return message;
    }
    let mut out = message;
    out.push_str("\nwhile releasing the example's state:");
    for e in release_failures {
        out.push_str("\n  - ");
        out.push_str(&e.message);
    }
    out
}

/// Mirrors `JSON.stringify`'s quoting of the TS doc-string error message closely
/// enough for a human-readable message (never parsed back).
/// Renders `s` the way `JSON.stringify` does in the TypeScript port.
///
/// Every port quotes doc-string mismatch messages identically because the text is
/// matched by substring in an `error` fence — a port that quotes differently fails
/// an oath its siblings pass. Escaping only `\\`, `"` and `\n` is not enough: doc
/// strings routinely carry tab-indented code.
pub(crate) fn quote(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A registration-time (author-wiring) error — never a step failure.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RegistryError {
    /// A duplicate step expression; the message lists both source positions.
    DuplicateStep(String),
    /// The cucumber expression failed to compile (e.g. undefined parameter type).
    Expression(String),
    /// A parameter type declared twice (or under a built-in's name); the message
    /// lists both source positions.
    DuplicateParameterType(String),
    /// A comparator registered for something that is no media type, or for a
    /// media type that already has one (ADR 0023).
    Comparator(String),
}

impl RegistryError {
    /// The human-readable message, whichever the variant.
    pub fn message(&self) -> &str {
        match self {
            RegistryError::DuplicateStep(m)
            | RegistryError::Expression(m)
            | RegistryError::DuplicateParameterType(m)
            | RegistryError::Comparator(m) => m,
        }
    }
}

impl std::fmt::Display for RegistryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.message())
    }
}

impl std::error::Error for RegistryError {}
