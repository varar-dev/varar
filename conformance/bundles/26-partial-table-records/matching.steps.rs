//! Rust sibling of `matching.steps.ts` (bundle `26-partial-table-records`).
//!
//! A sensor returns the same type it takes, so these whole-table sensors take
//! the table as a `Value` (rows of cells) to return records rather than rows.

use varar::{FromSlot, Steps, Value};

/// How far apart the two days are decides the verdict: the same day is high,
/// up to two days medium, three days low, and beyond that no match.
fn verdict(paid: &str, posted: &str) -> &'static str {
    let paid: i64 = paid.parse().unwrap_or(0);
    let posted: i64 = posted.parse().unwrap_or(0);
    match (posted - paid).abs() {
        0 => "high",
        1..=2 => "medium",
        3 => "low",
        _ => "no match",
    }
}

/// One returned row: a record holding only `column`.
fn record(column: &str, value: &str) -> Value {
    Value::map([(column.to_string(), Value::from(value))])
}

pub fn register(s: &mut Steps<()>) {
    // A whole-table check that returns records with only the column it computes
    // (#114): the inputs and the "why" column are for people, and are not checked.
    s.sensor("Each pair below is judged on its days alone:", |_ctx: (), table: Value| {
        let rows = Vec::<Vec<String>>::from_slot(&table)?;
        Ok(Value::list(
            rows.iter()
                .skip(1)
                .map(|row| record("verdict", verdict(&row[0], &row[1]))),
        ))
    });
    // A misspelt key names no column, so it is a shape error rather than a row
    // that silently checks nothing.
    s.sensor("Each pair below is judged with a typo:", |_ctx: (), table: Value| {
        let rows = Vec::<Vec<String>>::from_slot(&table)?;
        Ok(Value::list(rows.iter().skip(1).map(|_| record("verdcit", "high"))))
    });
}

pub fn state() {}
