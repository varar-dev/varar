//! The cross-port wire format of `.varar/<oath_path>.json` (ADR 0014). Every port
//! builds this same value; the parsed result must match — see
//! `conformance/run-results/README.md` for what that pins, and why the bundle
//! goldens don't cover it.

use varar_core::json_value::parse_json_value;
use varar_core::result::{
    AnchorRange, CellDifference, CellFailure, ExampleFailure, ExampleResult, OathResults,
    ReferencedDocument, Status, to_wire_json,
};

fn results() -> OathResults {
    OathResults {
        version: 3,
        group: Some("browser".to_string()),
        oath_path: "varar/library.md".to_string(),
        source_hash: "fnv1a:1622dfca".to_string(),
        documents: vec![ReferencedDocument {
            path: "varar/shared/loans.md".to_string(),
            source_hash: "fnv1a:2f0e1d3c".to_string(),
        }],
        examples: vec![
            ExampleResult {
                name: "Maya borrowed *Emma*, due back on June 1, 2026".to_string(),
                status: Status::Passed,
                lines: vec![3, 4],
                failure: None,
                release_failures: Vec::new(),
            },
            ExampleResult {
                name: "Ben borrowed *Dune* for £2.50 & kept it".to_string(),
                status: Status::Failed,
                lines: vec![13, 14],
                failure: Some(ExampleFailure {
                    line: 14,
                    message: "expected £2.50 but was £3.00\nand the library <refused>".to_string(),
                    stack: "<stack>".to_string(),
                    cells: Some(vec![CellFailure {
                        replacement: Some("£3.00".to_string()),
                        ..CellFailure::new(71, 77, "£3.00")
                    }]),
                    anchor: Some(AnchorRange { from: 60, to: 90 }),
                    doc_path: None,
                }),
                release_failures: Vec::new(),
            },
            ExampleResult {
                name: "Noor borrowed *Kindred*".to_string(),
                status: Status::Failed,
                lines: vec![8, 9],
                failure: Some(ExampleFailure {
                    line: 9,
                    message: "expected the library to refuse".to_string(),
                    stack: "<stack>".to_string(),
                    cells: None,
                    anchor: None,
                    doc_path: None,
                }),
                release_failures: Vec::new(),
            },
            // A failure inside a section this oath referenced (ADR 0016): every
            // offset is into varar/shared/loans.md, named by doc_path and hashed
            // in documents. `lines` holds only this oath's own lines.
            ExampleResult {
                name: "An overdue loan blocks a new one".to_string(),
                status: Status::Failed,
                lines: vec![20],
                failure: Some(ExampleFailure {
                    line: 6,
                    message: "expected 3 but was 2".to_string(),
                    stack: "<stack>".to_string(),
                    cells: Some(vec![CellFailure::new(41, 42, "2")]),
                    anchor: Some(AnchorRange { from: 41, to: 42 }),
                    doc_path: Some("varar/shared/loans.md".to_string()),
                }),
                release_failures: Vec::new(),
            },
            // Its steps passed, but releasing its state failed (ADR 0021): no
            // `failure`, only `releaseFailures`, on the example's first line.
            ExampleResult {
                name: "Kai borrowed *Beloved*".to_string(),
                status: Status::Failed,
                lines: vec![24, 25],
                failure: None,
                release_failures: vec![release_failure(24, "the server did not stop")],
            },
            // A failed example whose release failed too: both are reported, the
            // example's own failure first, then every release error in order.
            ExampleResult {
                name: "Ida borrowed *Middlemarch*".to_string(),
                status: Status::Failed,
                lines: vec![28],
                failure: Some(ExampleFailure {
                    line: 28,
                    message: "expected the library to agree".to_string(),
                    stack: "<stack>".to_string(),
                    cells: None,
                    anchor: None,
                    doc_path: None,
                }),
                release_failures: vec![
                    release_failure(28, "the page did not close"),
                    release_failure(28, "the server did not stop"),
                ],
            },
            // Not in the group the run picked (ADR 0020): it did not run, so it
            // has neither `failure` nor `releaseFailures`.
            ExampleResult {
                name: "Lea borrowed *Persuasion*".to_string(),
                status: Status::Skipped,
                lines: vec![31, 32],
                failure: None,
                release_failures: Vec::new(),
            },
            // An image that differs (ADR 0023): the cell's actual side is a
            // file the run produced, and so is the picture of the difference.
            ExampleResult {
                name: "The reading room looks like this".to_string(),
                status: Status::Failed,
                lines: vec![35, 37],
                failure: Some(ExampleFailure {
                    line: 35,
                    message: "image: expected varar/images/reading-room.png but was .varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)".to_string(),
                    stack: "<stack>".to_string(),
                    cells: Some(vec![CellFailure {
                        from: 120,
                        to: 162,
                        actual: ".varar/artifacts/varar/library.md/37-actual.png".to_string(),
                        replacement: None,
                        media_type: Some("image/png".to_string()),
                        difference: Some(CellDifference {
                            summary: "128 of 4480 pixels differ".to_string(),
                            path: Some(
                                ".varar/artifacts/varar/library.md/37-difference.png".to_string(),
                            ),
                            media_type: Some("image/png".to_string()),
                        }),
                    }]),
                    anchor: Some(AnchorRange { from: 120, to: 162 }),
                    doc_path: None,
                }),
                release_failures: Vec::new(),
            },
            // A difference in words alone.
            ExampleResult {
                name: "The floor plan looks like this".to_string(),
                status: Status::Failed,
                lines: vec![41, 43],
                failure: Some(ExampleFailure {
                    line: 41,
                    message: "image: expected varar/images/floor-plan.svg but was .varar/artifacts/varar/library.md/43-actual.svg (the files differ)".to_string(),
                    stack: "<stack>".to_string(),
                    cells: Some(vec![CellFailure {
                        from: 200,
                        to: 240,
                        actual: ".varar/artifacts/varar/library.md/43-actual.svg".to_string(),
                        replacement: None,
                        media_type: Some("image/svg+xml".to_string()),
                        difference: Some(CellDifference {
                            summary: "the files differ".to_string(),
                            path: None,
                            media_type: None,
                        }),
                    }]),
                    anchor: Some(AnchorRange { from: 200, to: 240 }),
                    doc_path: None,
                }),
                release_failures: Vec::new(),
            },
        ],
    }
}

fn release_failure(line: i64, message: &str) -> ExampleFailure {
    ExampleFailure {
        line,
        message: message.to_string(),
        stack: "<stack>".to_string(),
        cells: None,
        anchor: None,
        doc_path: None,
    }
}

#[test]
fn the_wire_format_matches_the_cross_port_fixture() {
    // By CONTENT: the file has to SAY the same thing in every port — field names,
    // the shapes, and an optional member absent rather than null.
    let expected = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../conformance/run-results/expected.json"),
    )
    .expect("the cross-port fixture is readable");
    assert_eq!(parse_json_value(&expected), parse_json_value(&to_wire_json(&results())));
}
