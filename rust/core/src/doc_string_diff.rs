//! Doc-string comparison — port of `doc-string-diff.ts` / `DocStringDiff.java`.

use crate::cell_diff::{CellMismatch, Side, SideValue};
use crate::error::{StepError, quote};
use crate::span::Span;
use crate::value::Value;

/// The label a doc-string cell carries in a [`CellMismatch`], so its mismatch
/// message reads `doc string: expected … but was …`.
pub const DOC_STRING_LABEL: &str = "doc string";

/// Whether a fenced block can hold this content as written: every line ends
/// with a newline, and none could be read as the closing fence.
fn fits_fence(content: &str) -> bool {
    (content.is_empty() || content.ends_with('\n'))
        && !content.split('\n').any(|line| {
            let indent = line.len() - line.trim_start_matches(' ').len();
            indent <= 3 && (line[indent..].starts_with("```") || line[indent..].starts_with("~~~"))
        })
}

/// Compares a doc-string step's return against the fence body (exact equality,
/// trailing newline included).
///
/// A doc string is ONE CELL, compared whole, so a difference is an ordinary
/// [`CellMismatch`] and the executor raises the same [`StepError::CellMismatch`] as
/// any other cell. `expected`/`actual` are quoted: a doc string routinely
/// differs only in whitespace, and bare text would render a missing trailing
/// newline as no difference at all.
///
/// `None` → no check. A non-string return → [`StepError::ReturnShape`].
pub fn compare_doc_string(
    returned: Option<&Value>,
    content: &str,
    span: Span,
) -> Result<Option<CellMismatch>, StepError> {
    let s = match returned {
        None => return Ok(None),
        Some(Value::String(s)) => s,
        Some(other) => {
            return Err(StepError::ReturnShape(format!(
                "expected a doc string (string), got {}",
                other.type_name()
            )));
        }
    };
    if s == content {
        Ok(None)
    } else {
        let side = |value: &str| Side {
            value: SideValue::Value(Value::from(value)),
            text: quote(value),
            fallback: false,
        };
        Ok(Some(CellMismatch {
            label: DOC_STRING_LABEL.to_string(),
            span,
            expected: side(content),
            actual: side(s),
            difference: None,
            replacement: fits_fence(s).then(|| s.clone()),
        }))
    }
}
