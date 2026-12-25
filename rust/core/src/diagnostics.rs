//! Diagnostics produced by the planner — port of the subset of `diagnostics.ts`
//! that `Plan` needs / `Diagnostics.java`.

use crate::span::Span;

/// Diagnostic severity. `Info` is not constructed today.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Severity {
    Error,
    Warning,
    Info,
}

/// The closed set of diagnostic codes the planner produces. `Ord` follows the
/// Java enum's declaration order (ordinal), matching its sort semantics.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum DiagnosticCode {
    AmbiguousMatch,
    ErrorFenceWithoutStep,
    Drift,
    /// Reference blocks (ADR 0016): a link that resolves to no oath, to a
    /// section with no steps, to a chain that reaches itself, or to an anchor
    /// that names more than one heading.
    ReferenceNotFound,
    ReferenceEmpty,
    ReferenceCycle,
    AmbiguousAnchor,
    /// Tag comments (ADR 0020): one that tags nothing, and one whose paragraph
    /// merges into the example already open.
    TagAttachesToNothing,
    TagMergesIntoExample,
    /// An oath that plans no example at all (#220).
    OathWithoutExamples,
}

/// One diagnostic: its code, severity, the human-readable message (worded as
/// in `diagnostics.ts`, so a failing run reads the same in every port) and the
/// source span it points at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Diagnostic {
    pub code: DiagnosticCode,
    pub severity: Severity,
    pub message: String,
    pub span: Span,
}

impl DiagnosticCode {
    /// The code's wire name, e.g. `reference-not-found`.
    pub fn as_str(self) -> &'static str {
        match self {
            DiagnosticCode::AmbiguousMatch => "ambiguous-match",
            DiagnosticCode::ErrorFenceWithoutStep => "error-fence-without-step",
            DiagnosticCode::Drift => "drift",
            DiagnosticCode::ReferenceNotFound => "reference-not-found",
            DiagnosticCode::ReferenceEmpty => "reference-empty",
            DiagnosticCode::ReferenceCycle => "reference-cycle",
            DiagnosticCode::AmbiguousAnchor => "ambiguous-anchor",
            DiagnosticCode::TagAttachesToNothing => "tag-attaches-to-nothing",
            DiagnosticCode::TagMergesIntoExample => "tag-merges-into-example",
            DiagnosticCode::OathWithoutExamples => "oath-without-examples",
        }
    }
}

/// One step definition an ambiguous sentence matched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub expression: String,
    pub source_file: String,
    pub source_line: usize,
}

fn error(code: DiagnosticCode, message: String, span: Span) -> Diagnostic {
    Diagnostic {
        code,
        severity: Severity::Error,
        message,
        span,
    }
}

/// An oath that plans no example at all: nothing in it runs, so it would pass
/// by default and prove nothing (#220). Either a specification written
/// ahead of its steps, or a document that is not an oath at all. Not reported
/// when a reference runs the oath's paragraphs elsewhere, or when another error
/// already explains why nothing was planned.
pub fn oath_without_examples(span: Span) -> Diagnostic {
    error(
        DiagnosticCode::OathWithoutExamples,
        "This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out of the `docs` globs in varar.config.json."
            .to_string(),
        span,
    )
}

/// A tag comment (ADR 0020) whose next block is not a heading or a paragraph
/// that belongs to an example: it tags nothing. An error, because a selection
/// by tag would quietly shrink by the examples its author meant to tag.
pub fn tag_attaches_to_nothing(span: Span) -> Diagnostic {
    error(
        DiagnosticCode::TagAttachesToNothing,
        "This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an example."
            .to_string(),
        span,
    )
}

/// A tag comment above a heading whose section, subsections included, holds no
/// example. It tags nothing just as one above prose does, and gets the same
/// code: the section was declared to hold examples and none of its paragraphs
/// runs (#220).
pub fn tag_covers_no_example(span: Span) -> Diagnostic {
    Diagnostic {
        code: DiagnosticCode::TagAttachesToNothing,
        severity: Severity::Error,
        message: "This tag comment tags nothing: there is no example in what it covers."
            .to_string(),
        span,
    }
}

/// A tag comment above a paragraph that joins the example already open — a
/// comment is not a delimiter, so the two paragraphs are one example. The tags
/// still apply to that whole example; the author most likely forgot a `---`.
pub fn tag_merges_into_example(span: Span) -> Diagnostic {
    Diagnostic {
        code: DiagnosticCode::TagMergesIntoExample,
        severity: Severity::Warning,
        message: "This tag comment is above a paragraph that continues the example before it, so it tags that whole example. Add a `---` or a heading above the comment to start a new example."
            .to_string(),
        span,
    }
}

/// Builds an `ambiguous-match` diagnostic for the sentence `text` at `span`.
pub fn ambiguous_match(text: &str, span: Span, candidates: &[Candidate]) -> Diagnostic {
    let lines: Vec<String> = candidates
        .iter()
        .map(|c| format!("  '{}'    at {}:{}", c.expression, c.source_file, c.source_line))
        .collect();
    error(
        DiagnosticCode::AmbiguousMatch,
        format!("Ambiguous step: \"{text}\"\nMatched by:\n{}", lines.join("\n")),
        span,
    )
}

/// Builds an `error-fence-without-step` diagnostic pointing at `span`.
pub fn error_fence_without_step(span: Span) -> Diagnostic {
    error(
        DiagnosticCode::ErrorFenceWithoutStep,
        "This `error` fence marks the example as expected-to-fail, but the example has no step to run."
            .to_string(),
        span,
    )
}

/// A reference block (ADR 0016) points at an oath the workspace does not hold.
/// Never prose: a link-only block that resolves to nothing has no other
/// reading, so it fails the run rather than degrading silently.
pub fn reference_not_found(text: &str, path: &str, span: Span) -> Diagnostic {
    error(
        DiagnosticCode::ReferenceNotFound,
        format!(
            "Reference to \"{text}\" points at \"{path}\", which is not an oath in this workspace.\n\
             Check the path, and that the file is matched by the `docs` globs in varar.config.json."
        ),
        span,
    )
}

/// The referenced document exists but the section contributes no steps — a
/// mistyped anchor, or a section that is pure prose.
pub fn reference_empty(text: &str, path: &str, slug: &str, span: Span) -> Diagnostic {
    let place = if slug.is_empty() {
        path.to_string()
    } else {
        format!("{path}#{slug}")
    };
    error(
        DiagnosticCode::ReferenceEmpty,
        format!(
            "Reference to \"{text}\" resolves to \"{place}\", which contributes no steps.\n\
             Check the heading the anchor names, and that its section contains a matching paragraph."
        ),
        span,
    )
}

/// References nest to any depth, so a chain that reaches a section already on
/// it is reported rather than recursed into.
pub fn reference_cycle(chain: &[String], span: Span) -> Diagnostic {
    error(
        DiagnosticCode::ReferenceCycle,
        format!("Reference cycle: {}.", chain.join(" \u{2192} ")),
        span,
    )
}

/// The anchor names more than one heading in the target document (two headings
/// slugify identically), so the reference could mean either section. Reported
/// rather than guessed: rename the headings so each has an anchor of its own.
pub fn ambiguous_anchor(
    text: &str,
    path: &str,
    slug: &str,
    heading_lines: &[usize],
    span: Span,
) -> Diagnostic {
    let lines: Vec<String> = heading_lines.iter().map(|l| l.to_string()).collect();
    error(
        DiagnosticCode::AmbiguousAnchor,
        format!(
            "Reference to \"{text}\" is ambiguous: \"{path}\" has {} headings with the anchor \"#{slug}\" (lines {}).\n\
             Rename the headings so each has an anchor of its own.",
            heading_lines.len(),
            lines.join(", ")
        ),
        span,
    )
}
