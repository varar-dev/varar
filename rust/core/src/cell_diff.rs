//! Table row/cell comparison — port of `cell-diff.ts`.
//! `Object` + `instanceof Map`/`List` duck-typing becomes matching on [`Value`].

use std::collections::BTreeMap;

use crate::ast::Table;
use crate::error::StepError;
use crate::span::Span;
use crate::value::Value;

/// One side of a mismatched cell: the value itself, and the text that shows it.
/// `fallback` marks a text that is a port's own best-effort rendering of a
/// value nothing said how to format.
#[derive(Clone, Debug, PartialEq)]
pub struct Side {
    pub value: SideValue,
    pub text: String,
    pub fallback: bool,
}

/// What a [`Side`] holds.
#[derive(Clone, Debug, PartialEq)]
pub enum SideValue {
    /// A compared value: a parameter, or a cell's text.
    Value(Value),
    /// The image an oath points at (ADR 0023), which nobody has read.
    ImageFile { path: String, media_type: String },
    /// A file the run produced: the image a sensor returned.
    File(FileContent),
}

/// A file the run produced, to be written at `path`, relative to the project.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileContent {
    pub path: String,
    pub media_type: String,
    pub bytes: Vec<u8>,
}

/// How the two sides of a cell differ: in words, and optionally as a file (a
/// picture of the difference between two images).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Difference {
    pub summary: String,
    pub file: Option<FileContent>,
}

/// One CELL that differs — the atomic value a sensor checks against the
/// document (a table cell, a header-bound row's cell, a value captured from a
/// paragraph, a doc string, an image). Compare functions answer the cells that
/// differ, and only those.
#[derive(Clone, Debug, PartialEq)]
pub struct CellMismatch {
    pub label: String,
    pub span: Span,
    pub expected: Side,
    pub actual: Side,
    pub difference: Option<Difference>,
    /// The exact text that, put at `span`, would make this cell pass (ADR
    /// 0024). Present only when it is in the oath's own notation: a table
    /// cell, a doc string's content, a parameter rendered by its type's
    /// `format`. Absent for a fallback rendering, for an image (accepted by
    /// copying a file), and for a text the cell cannot hold.
    pub replacement: Option<String>,
}

/// Whether a table cell can hold this text as written: a cell reaches a step
/// trimmed, ends at an unescaped `|`, and is one line.
pub fn fits_table_cell(text: &str) -> bool {
    if text != text.trim() || text.contains(['\r', '\n']) {
        return false;
    }
    let mut previous = None;
    for c in text.chars() {
        if c == '|' && previous != Some('\\') {
            return false;
        }
        previous = Some(c);
    }
    true
}

impl CellMismatch {
    /// A mismatch between two texts: each side's value is its text.
    pub fn text(
        label: impl Into<String>,
        span: Span,
        expected: impl Into<String>,
        actual: impl Into<String>,
    ) -> CellMismatch {
        let side = |text: String| Side {
            value: SideValue::Value(Value::String(text.clone())),
            text,
            fallback: false,
        };
        let actual = actual.into();
        CellMismatch {
            label: label.into(),
            span,
            expected: side(expected.into()),
            replacement: fits_table_cell(&actual).then(|| actual.clone()),
            actual: side(actual),
            difference: None,
        }
    }

    /// `label: expected … but was …`, and the difference's summary when there
    /// is one.
    pub fn message(&self) -> String {
        let base =
            format!("{}: expected {} but was {}", self.label, self.expected.text, self.actual.text);
        match &self.difference {
            Some(difference) => format!("{base} ({})", difference.summary),
            None => base,
        }
    }

    /// The file on the actual side, when it is one.
    pub fn actual_file(&self) -> Option<&FileContent> {
        match &self.actual.value {
            SideValue::File(file) => Some(file),
            _ => None,
        }
    }
}

/// One checked column of one header-bound row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowCheck {
    pub column: String,
    pub value: String,
    pub span: Span,
}

impl RowCheck {
    pub fn new(column: impl Into<String>, value: impl Into<String>, span: Span) -> RowCheck {
        RowCheck {
            column: column.into(),
            value: value.into(),
            span,
        }
    }
}

/// Display rules 2–4 of the mismatch-rendering chain: a string as-is, anything
/// else a best-effort stringification.
pub fn render_cell_value(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Int(i) => i.to_string(),
        Value::Float(d) => format!("{d}"),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".to_string(),
        // Port-native fallback (deliberately outside conformance): a bundle that
        // pins an object-valued actual must give the parameter type a `format`.
        Value::List(_) | Value::Map(_) | Value::Opaque(_) => format!("{value:?}"),
    }
}

/// Compares a row step's returned map against the row's cells, answering the
/// cells that differ. Only columns
/// present on `returned` are checked; a non-map/`None` return checks nothing.
/// A key that is no column, or a map with no column at all, is a
/// [`StepError::ReturnShape`] (#114).
pub fn compare_row(
    returned: Option<&Value>,
    checks: &[RowCheck],
) -> Result<Vec<CellMismatch>, StepError> {
    let Some(Value::Map(obj)) = returned else {
        return Ok(Vec::new());
    };
    let columns: Vec<&str> = checks.iter().map(|c| c.column.as_str()).collect();
    check_record_columns(obj, &columns, "")?;
    let mut diffs = Vec::new();
    for check in checks {
        let Some(value) = obj.get(&check.column) else {
            continue;
        };
        let actual = render_cell_value(value);
        if actual != check.value {
            diffs.push(CellMismatch::text(
                check.column.clone(),
                check.span,
                check.value.clone(),
                actual,
            ));
        }
    }
    Ok(diffs)
}

/// A returned record checks only the columns it has (#114), so its keys must be
/// columns of the table — a misspelt key would otherwise check nothing — and it
/// must have at least one, or it checks nothing at all.
fn check_record_columns(
    record: &BTreeMap<String, Value>,
    columns: &[&str],
    location: &str,
) -> Result<(), StepError> {
    if let Some(unknown) = record.keys().find(|k| !columns.contains(&k.as_str())) {
        return Err(StepError::ReturnShape(format!("{location}unknown column \"{unknown}\"")));
    }
    if !columns.iter().any(|c| record.contains_key(*c)) {
        return Err(StepError::ReturnShape(format!("{location}returned no column of the table")));
    }
    Ok(())
}

/// Compares a whole-table step's returned table against the input table (the
/// header row is labels, never compared). Rows given as arrays reproduce every
/// column; rows given as records check only the columns each record has, so a
/// table can carry columns for people alone (#114). `None` checks nothing;
/// type/shape problems return [`StepError::ReturnShape`], including a record
/// key that is no column and a record with no column at all.
pub fn compare_table(
    returned: Option<&Value>,
    input: &Table,
) -> Result<Vec<CellMismatch>, StepError> {
    let rows = match returned {
        None => return Ok(Vec::new()),
        Some(Value::List(rows)) => rows,
        Some(other) => {
            return Err(StepError::ReturnShape(format!(
                "expected a table (array of rows), got {}",
                other.type_name()
            )));
        }
    };
    let columns = &input.header.cells;
    let data_rows = &input.rows;
    if rows.len() != data_rows.len() {
        return Err(StepError::ReturnShape(format!(
            "expected {} row(s), got {}",
            data_rows.len(),
            rows.len()
        )));
    }
    let all_arrays = rows.iter().all(|r| matches!(r, Value::List(_)));
    let all_records = rows.iter().all(|r| matches!(r, Value::Map(_)));
    if !all_arrays && !all_records {
        return Err(StepError::ReturnShape(
            "table rows must be all arrays or all objects".to_string(),
        ));
    }

    let column_names: Vec<&str> = columns.iter().map(String::as_str).collect();
    let mut diffs = Vec::new();
    for (i, (data_row, ret)) in data_rows.iter().zip(rows).enumerate() {
        if let Value::Map(rec) = ret {
            check_record_columns(rec, &column_names, &format!("row {i}: "))?;
        }
        if all_arrays {
            if let Value::List(cells) = ret {
                if cells.len() != columns.len() {
                    return Err(StepError::ReturnShape(format!(
                        "row {}: expected {} column(s), got {}",
                        i,
                        columns.len(),
                        cells.len()
                    )));
                }
            }
        }
        for (j, column) in columns.iter().enumerate() {
            let actual_value: &Value = if all_arrays {
                let Value::List(cells) = ret else {
                    unreachable!()
                };
                &cells[j]
            } else {
                let Value::Map(rec) = ret else { unreachable!() };
                match rec.get(column) {
                    Some(v) => v,
                    None => continue,
                }
            };
            let expected = data_row.cells.get(j).map_or("", |c| c.as_str());
            let actual = render_cell_value(actual_value);
            let span = data_row.cell_spans.get(j).copied().unwrap_or(data_row.span);
            if actual != expected {
                diffs.push(CellMismatch::text(column.clone(), span, expected, actual));
            }
        }
    }
    Ok(diffs)
}
