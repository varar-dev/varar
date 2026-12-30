//! Port of `FailureTest.java` / `failure.test.ts`. Java's synthetic
//! `StackTraceElement` frame becomes a structural [`FailureLocation`]; the
//! regex-escape case becomes an exact path-match check. The "message/stack is a
//! String" type assertions are dropped (type-level in Rust).

use varar_core::cell_diff::CellMismatch;
use varar_core::doc_string_diff::compare_doc_string;
use varar_core::error::{FailureLocation, HandlerError, StepError, StepFailure};
use varar_core::failure::{to_example_failures, to_failure};
use varar_core::result::{AnchorRange, CellFailure};
use varar_core::span::Span;

fn located(error: StepError, path: &str, line: usize) -> StepFailure {
    StepFailure {
        error,
        location: Some(FailureLocation {
            label: String::new(),
            path: path.to_string(),
            line,
            anchor: AnchorRange { from: 0, to: 1 },
        }),
        release_failures: Vec::new(),
    }
}

#[test]
fn to_failure_extracts_cells_from_a_cell_mismatch() {
    let source = "a | 5 |";
    let sf = StepFailure::bare(StepError::CellMismatch(vec![CellMismatch::text(
        "n",
        Span::from_offsets(source, 4, 5),
        "5",
        "4",
    )]));
    let f = to_failure(&sf, "oath.md", 3);
    let cell = CellFailure {
        replacement: Some("4".to_string()),
        ..CellFailure::new(4, 5, "4")
    };
    assert_eq!(Some(vec![cell]), f.cells);
}

#[test]
fn to_failure_extracts_a_doc_string_mismatch_as_a_cell() {
    let source = "Hello!\n";
    let diff = compare_doc_string(
        Some(&varar_core::value::Value::from("Goodbye!\n")),
        "Hello!\n",
        Span::from_offsets(source, 0, 7),
    )
    .unwrap()
    .unwrap();
    let sf = StepFailure::bare(StepError::CellMismatch(vec![diff]));
    let f = to_failure(&sf, "oath.md", 3);
    let cell = CellFailure {
        replacement: Some("Goodbye!\n".to_string()),
        ..CellFailure::new(0, 7, "\"Goodbye!\\n\"")
    };
    assert_eq!(Some(vec![cell]), f.cells);
}

#[test]
fn to_failure_leaves_cells_null_for_a_plain_exception_or_return_shape() {
    let plain = StepFailure::bare(StepError::Handler(HandlerError::new("nope")));
    assert_eq!(None, to_failure(&plain, "oath.md", 3).cells);
    let shape = StepFailure::bare(StepError::ReturnShape("bad".to_string()));
    assert_eq!(None, to_failure(&shape, "oath.md", 3).cells);
}

#[test]
fn to_failure_reads_the_failing_line_from_an_injected_location_else_falls_back() {
    let with_frame = located(StepError::Handler(HandlerError::new("boom")), "docs/a.md", 12);
    assert_eq!(12, to_failure(&with_frame, "docs/a.md", 99).line);

    let no_frame = StepFailure::bare(StepError::Handler(HandlerError::new("boom")));
    assert_eq!(99, to_failure(&no_frame, "docs/a.md", 99).line);
}

#[test]
fn to_failure_records_the_document_a_spliced_step_was_written_in() {
    // A location naming a document other than the oath being run is a step a
    // reference block spliced in from that document (ADR 0016). Its line and
    // anchor are the precise ones — they are simply offsets into that file,
    // which is what `doc_path` says.
    let sf = located(StepError::Handler(HandlerError::new("boom")), "shared.md", 7);
    let failure = to_failure(&sf, "a.md", 42);
    assert_eq!(Some("shared.md".to_string()), failure.doc_path);
    assert_eq!(7, failure.line);
}

// ADR 0021: what an example reports in its run result.

#[test]
fn to_example_failures_reports_a_failed_examples_release_errors_beside_its_failure() {
    let mut failure = located(StepError::Handler(HandlerError::new("boom")), "oath.md", 7);
    failure.release_failures = vec![HandlerError::new("the page did not close")];
    let (own, released) = to_example_failures(&failure, "oath.md", 5);
    assert_eq!(own.map(|f| f.message), Some("boom".to_string()));
    assert_eq!(released.len(), 1);
    let release = &released[0];
    assert_eq!((release.line, release.message.as_str()), (5, "the page did not close"));
    assert_eq!((&release.cells, &release.anchor, &release.doc_path), (&None, &None, &None));
}

#[test]
fn to_example_failures_reports_only_release_errors_when_the_steps_passed() {
    let mut failure = StepFailure::bare(StepError::Release);
    failure.release_failures = vec![
        HandlerError::new("the page did not close"),
        HandlerError::new("the server did not stop"),
    ];
    let (own, released) = to_example_failures(&failure, "oath.md", 5);
    assert_eq!(own, None);
    let messages: Vec<&str> = released.iter().map(|f| f.message.as_str()).collect();
    assert_eq!(messages, vec!["the page did not close", "the server did not stop"]);
}

#[test]
fn to_example_failures_reports_no_release_errors_when_release_raised_nothing() {
    let failure = StepFailure::bare(StepError::Handler(HandlerError::new("boom")));
    let (own, released) = to_example_failures(&failure, "oath.md", 5);
    assert!(own.is_some());
    assert!(released.is_empty());
}
