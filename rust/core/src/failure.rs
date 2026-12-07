//! Converts a caught step failure into the structured [`ExampleFailure`] payload
//! — port of `failure.ts` / `Failure.java`. The Java stack-trace-scraping
//! machinery becomes a structural [`FailureLocation`] lookup by exact path match.

use crate::error::{StepError, StepFailure};
use crate::result::{CellFailure, ExampleFailure};

/// A caught step failure → the `ExampleResult.failure` payload. `fallback_line`
/// is used when `failure` carries no location matching `oath_path`.
pub fn to_failure(failure: &StepFailure, oath_path: &str, fallback_line: i64) -> ExampleFailure {
    let message = failure.error.message();

    let cells = match &failure.error {
        StepError::CellMismatch(cells) => {
            let failing: Vec<CellFailure> = cells
                .iter()
                .filter(|c| !c.ok)
                .map(|c| CellFailure::new(c.span.start_offset, c.span.end_offset, c.actual.clone()))
                .collect();
            (!failing.is_empty()).then_some(failing)
        }
        _ => None,
    };

    // The location's path is the oath, or — for a step a reference block
    // spliced in (ADR 0016) — the document that step was written in. Either way
    // its line and anchor are the precise ones; `doc_path` says which file they
    // address.
    let here = failure.location.as_ref();
    let line = here.map_or(fallback_line, |l| l.line as i64);
    let doc_path = here.filter(|l| l.path != oath_path).map(|l| l.path.clone());
    // The executor recorded the anchor alongside the location, so this is the
    // failing step's span (or the first mismatched cell's) — what a renderer
    // underlines instead of the whole line. `None` when the failure carries no
    // location at all, i.e. it never passed through a step.
    let anchor = here.map(|l| l.anchor);

    let stack = render_stack(failure);
    ExampleFailure {
        line,
        message,
        stack,
        cells,
        anchor,
        doc_path,
    }
}

/// What an example that failed reports in its run result: `failure` for what
/// failed in its steps, and the release failures for what failed while
/// releasing its state (ADR 0021). An example whose steps passed and whose
/// release failed has only release failures. A release error has no step, so
/// its `line` is `first_line`, the example's first line.
pub fn to_example_failures(
    failure: &StepFailure,
    oath_path: &str,
    first_line: i64,
) -> (Option<ExampleFailure>, Vec<ExampleFailure>) {
    let own = (!failure.is_release_only()).then(|| to_failure(failure, oath_path, first_line));
    let released = failure
        .release_failures
        .iter()
        .map(|e| ExampleFailure {
            line: first_line,
            message: e.message.clone(),
            stack: e.message.clone(),
            cells: None,
            anchor: None,
            doc_path: None,
        })
        .collect();
    (own, released)
}

/// Display-only rendering of the failure's location (the Java `stack` field is
/// rendered from structural data, not scraped from it).
fn render_stack(failure: &StepFailure) -> String {
    match &failure.location {
        Some(l) => {
            format!("{}\n    at {} ({}:{})", failure.error.message(), l.label, l.path, l.line)
        }
        None => failure.error.message(),
    }
}
