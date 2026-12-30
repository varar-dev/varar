//! Pure human-readable rendering of a step failure, anchored to the `.md`.
//! Port of `varar_runner.render.render_failure`; reuses the core diff payloads.

use varar_core::error::{StepFailure, with_release_failures};

/// The failure as a test framework shows it. A framework that shows one error
/// per test gets the example's own failure first, then every error raised
/// while releasing its state (ADR 0021 §4).
pub fn render_failure(failure: &StepFailure, _source: &str, path: &str) -> String {
    with_release_failures(render_own(failure, path), &failure.release_failures)
}

fn render_own(failure: &StepFailure, path: &str) -> String {
    let error = &failure.error;
    if let Some(cells) = error.as_cell_mismatch() {
        let mut lines = vec![format!("Cell mismatch in {path}:")];
        for cell in cells {
            let difference = match &cell.difference {
                Some(difference) => format!(" ({})", difference.summary),
                None => String::new(),
            };
            lines.push(format!(
                "  line {} | {} — expected: {:?}, actual: {:?}{difference}",
                cell.span.start_line, cell.label, cell.expected.text, cell.actual.text
            ));
        }
        return lines.join("\n");
    }
    error.message()
}
