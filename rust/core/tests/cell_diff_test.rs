//! Port of `CellDiffTest.java` / `cell-diff.test.ts`.

mod common;

use common::{vlist, vmap};
use varar_core::ast::{Block, Table};
use varar_core::cell_diff::{CellDiff, RowCheck, compare_row, compare_table};
use varar_core::error::StepError;
use varar_core::offsets::utf16_slice;
use varar_core::parse::parse;
use varar_core::span::Span;
use varar_core::value::Value;

const SPAN: Span = Span {
    start_offset: 0,
    end_offset: 1,
    start_line: 1,
    start_col: 1,
    end_line: 1,
    end_col: 2,
};

fn checks() -> Vec<RowCheck> {
    vec![
        RowCheck::new("dice", "3, 3, 3, 4, 4", SPAN),
        RowCheck::new("score", "9", SPAN),
    ]
}

const TABLE_SRC: &str = "# T\n\nthese:\n\n| before | after |\n| ------ | ----- |\n| var    | VAR   |\n| bdd    | BDD   |";

fn table_of(source: &str) -> Table {
    let doc = parse("t.md", source);
    doc.examples[0]
        .body
        .iter()
        .find_map(|b| {
            if let Block::Table(t) = b {
                Some(t.clone())
            } else {
                None
            }
        })
        .expect("no table parsed")
}

#[test]
fn a_returned_column_that_matches_its_cell_is_ok() {
    let diffs = compare_row(Some(&vmap(vec![("score", Value::Int(9))])), &checks()).unwrap();
    assert_eq!(vec![CellDiff::new("score", SPAN, "9", "9", true)], diffs);
}

#[test]
fn a_returned_column_that_differs_is_not_ok_with_expected_and_actual() {
    let diffs = compare_row(Some(&vmap(vec![("score", Value::Int(6))])), &checks()).unwrap();
    assert_eq!(vec![CellDiff::new("score", SPAN, "9", "6", false)], diffs);
}

#[test]
fn columns_that_are_not_returned_are_inputs_not_checked() {
    let diffs = compare_row(Some(&vmap(vec![("score", Value::Int(9))])), &checks()).unwrap();
    let cols: Vec<String> = diffs.iter().map(|d| d.column.clone()).collect();
    assert_eq!(vec!["score".to_string()], cols);
}

fn shape_message<T: std::fmt::Debug>(r: Result<T, StepError>) -> String {
    match r.unwrap_err() {
        StepError::ReturnShape(m) => m,
        other => panic!("expected ReturnShape, got {other:?}"),
    }
}

// #114: only the returned columns are checked, so a key must name a column —
// a misspelt one would otherwise check nothing.
#[test]
fn a_returned_key_that_is_not_a_column_is_a_shape_error() {
    let returned = vmap(vec![("score", Value::from("9")), ("nope", Value::Int(1))]);
    assert_eq!("unknown column \"nope\"", shape_message(compare_row(Some(&returned), &checks())));
}

#[test]
fn a_returned_row_with_no_column_of_the_table_is_a_shape_error() {
    assert_eq!(
        "returned no column of the table",
        shape_message(compare_row(Some(&vmap(vec![])), &checks()))
    );
}

#[test]
fn null_non_map_return_checks_nothing() {
    assert_eq!(Vec::<CellDiff>::new(), compare_row(None, &checks()).unwrap());
    assert_eq!(Vec::<CellDiff>::new(), compare_row(Some(&Value::Int(42)), &checks()).unwrap());
}

#[test]
fn cell_mismatch_carries_the_cells_and_is_detectable() {
    let err = StepError::CellMismatch(vec![CellDiff::new("score", SPAN, "9", "6", false)]);
    assert!(err.as_cell_mismatch().is_some());
    assert!(
        StepError::Handler(varar_core::error::HandlerError::new("x"))
            .as_cell_mismatch()
            .is_none()
    );
    assert_eq!("6", err.as_cell_mismatch().unwrap()[0].actual);
    assert!(err.message().contains("score"));
}

#[test]
fn compare_table_array_of_arrays_full_match_all_ok() {
    let table = table_of(TABLE_SRC);
    let diffs = compare_table(
        Some(&vlist(vec![
            vlist(vec![Value::from("var"), Value::from("VAR")]),
            vlist(vec![Value::from("bdd"), Value::from("BDD")]),
        ])),
        &table,
    )
    .unwrap();
    assert_eq!(4, diffs.len());
    assert!(diffs.iter().all(|d| d.ok));
}

#[test]
fn compare_table_array_of_records_full_match_all_ok() {
    let table = table_of(TABLE_SRC);
    let diffs = compare_table(
        Some(&vlist(vec![
            vmap(vec![
                ("before", Value::from("var")),
                ("after", Value::from("VAR")),
            ]),
            vmap(vec![
                ("before", Value::from("bdd")),
                ("after", Value::from("BDD")),
            ]),
        ])),
        &table,
    )
    .unwrap();
    assert!(diffs.iter().all(|d| d.ok));
}

#[test]
fn compare_table_one_wrong_cell_not_ok_with_expected_actual_span() {
    let table = table_of(TABLE_SRC);
    let diffs = compare_table(
        Some(&vlist(vec![
            vlist(vec![Value::from("var"), Value::from("WRONG")]),
            vlist(vec![Value::from("bdd"), Value::from("BDD")]),
        ])),
        &table,
    )
    .unwrap();
    let bad: Vec<&CellDiff> = diffs.iter().filter(|d| !d.ok).collect();
    assert_eq!(1, bad.len());
    assert_eq!("after", bad[0].column);
    assert_eq!("VAR", bad[0].expected);
    assert_eq!("WRONG", bad[0].actual);
    assert_eq!("VAR", utf16_slice(TABLE_SRC, bad[0].span.start_offset, bad[0].span.end_offset));
}

#[test]
fn compare_table_numbers_are_stringified_before_compare() {
    let table = table_of("# T\n\nthese:\n\n| n |\n| - |\n| 7 |");
    let diffs = compare_table(Some(&vlist(vec![vlist(vec![Value::Int(7)])])), &table).unwrap();
    assert!(diffs.iter().all(|d| d.ok));
}

#[test]
fn compare_table_null_return_checks_nothing() {
    let table = table_of(TABLE_SRC);
    assert_eq!(Vec::<CellDiff>::new(), compare_table(None, &table).unwrap());
}

// #114: a record checks only the columns it has, so a table can carry columns
// for people alone (a "why") that the step never echoes back.
#[test]
fn compare_table_a_record_checks_only_the_columns_it_returns() {
    let table = table_of(TABLE_SRC);
    let diffs = compare_table(
        Some(&vlist(vec![
            vmap(vec![("after", Value::from("VAR"))]),
            vmap(vec![("after", Value::from("BDX"))]),
        ])),
        &table,
    )
    .unwrap();
    let got: Vec<(&str, &str, &str, bool)> = diffs
        .iter()
        .map(|d| (d.column.as_str(), d.expected.as_str(), d.actual.as_str(), d.ok))
        .collect();
    assert_eq!(
        vec![
            ("after", "VAR", "VAR", true),
            ("after", "BDD", "BDX", false)
        ],
        got
    );
}

#[test]
fn compare_table_a_record_key_that_is_not_a_column_is_a_shape_error() {
    let table = table_of(TABLE_SRC);
    let returned = vlist(vec![
        vmap(vec![("after", Value::from("VAR"))]),
        vmap(vec![("before", Value::from("bdd")), ("aftr", Value::from("BDD"))]),
    ]);
    assert_eq!(
        "row 1: unknown column \"aftr\"",
        shape_message(compare_table(Some(&returned), &table))
    );
}

#[test]
fn compare_table_a_record_with_no_column_of_the_table_is_a_shape_error() {
    let table = table_of(TABLE_SRC);
    let returned = vlist(vec![vmap(vec![("after", Value::from("VAR"))]), vmap(vec![])]);
    assert_eq!(
        "row 1: returned no column of the table",
        shape_message(compare_table(Some(&returned), &table))
    );
}

#[test]
fn compare_table_shape_type_errors_throw_return_shape() {
    let table = table_of(TABLE_SRC);
    let is_shape =
        |r: Result<Vec<CellDiff>, StepError>| matches!(r.unwrap_err(), StepError::ReturnShape(_));
    assert!(is_shape(compare_table(Some(&Value::from("nope")), &table))); // not a list
    assert!(is_shape(compare_table(
        Some(&vlist(vec![vlist(vec![Value::from("var"), Value::from("VAR")])])),
        &table
    ))); // wrong row count
    assert!(is_shape(compare_table(
        Some(&vlist(vec![
            vlist(vec![Value::from("var")]),
            vlist(vec![Value::from("bdd")])
        ])),
        &table
    ))); // wrong width
    assert!(is_shape(compare_table(
        Some(&vlist(vec![
            vlist(vec![Value::from("var"), Value::from("VAR")]),
            vmap(vec![
                ("before", Value::from("bdd")),
                ("after", Value::from("BDD"))
            ]),
        ])),
        &table
    ))); // mixed forms
}
