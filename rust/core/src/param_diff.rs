//! Parameter comparison — port of `param-diff.ts`. Compares a sensor's returned
//! inline actuals against the values captured from the document.

use crate::cell_diff::{CellMismatch, Side, SideValue};
use crate::registry::FormatFn;
use crate::span::Span;
use crate::value::Value;

/// Compares `returned` against `expected` with no display formatters.
pub fn compare_params(
    returned: &[Value],
    expected: &[Value],
    param_spans: &[Span],
    source_texts: &[String],
) -> Vec<CellMismatch> {
    compare_params_with_formats(returned, expected, param_spans, source_texts, None)
}

/// Compares `returned` against `expected` (the captured args), answering one
/// [`CellMismatch`] per parameter that differs. `source_texts` supplies each
/// expected side's text; `formats` (aligned 1:1, `None` entries where a type
/// has none) renders texts only, never the verdict (which is structural
/// [`Value`] equality).
pub fn compare_params_with_formats(
    returned: &[Value],
    expected: &[Value],
    param_spans: &[Span],
    source_texts: &[String],
    formats: Option<&[Option<FormatFn>]>,
) -> Vec<CellMismatch> {
    let mut mismatches = Vec::new();
    for i in 0..expected.len() {
        // Structural equality is the verdict.
        if returned[i] == expected[i] {
            continue;
        }
        let format = formats.and_then(|f| f.get(i)).and_then(|opt| opt.as_ref());
        let expected_side = match source_texts.get(i) {
            Some(text) => Side {
                value: SideValue::Value(expected[i].clone()),
                text: text.clone(),
                fallback: false,
            },
            None => param_side(&expected[i], format),
        };
        let actual = param_side(&returned[i], format);
        mismatches.push(CellMismatch {
            label: format!("cell {}", i + 1),
            span: param_spans[i],
            expected: expected_side,
            // A text the type's `format` wrote is in the oath's notation (ADR 0024).
            replacement: (!actual.fallback).then(|| actual.text.clone()),
            actual,
            difference: None,
        });
    }
    mismatches
}

/// One side of a parameter mismatch: the type's `format` when it has one (and
/// it produces a text), else the shared string/primitive chain, marked as a
/// fallback.
fn param_side(value: &Value, format: Option<&FormatFn>) -> Side {
    if let Some(text) = format.and_then(|f| f(value)) {
        return Side {
            value: SideValue::Value(value.clone()),
            text,
            fallback: false,
        };
    }
    Side {
        value: SideValue::Value(value.clone()),
        text: crate::cell_diff::render_cell_value(value),
        fallback: true,
    }
}
