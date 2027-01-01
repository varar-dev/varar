//! Parses a Markdown/Gherkin table row (`| a | b |`) into trimmed cells + each
//! cell's source span — port of `table-cells.ts` / `TableCells.java`.

use crate::offsets::{java_strip, java_strip_leading, java_strip_trailing, utf16_index, utf16_len};
use crate::span::{SourceIndex, Span};

/// Parallel, same-length trimmed cells and their source spans.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowCells {
    pub cells: Vec<String>,
    pub cell_spans: Vec<Span>,
}

/// Splits `line_text` (a `| a | b |` row) into trimmed cells and each cell's
/// source span. `line_start_offset` is the row's UTF-16 start offset in `source`.
/// The outer pipes and any indentation are optional, per GFM.
pub fn parse_row_cells(line_text: &str, line_start_offset: usize, source: &str) -> RowCells {
    parse_row_cells_at(line_text, line_start_offset, &SourceIndex::new(source))
}

/// [`parse_row_cells`] against the [`SourceIndex`] of the source the row is in,
/// built once for every row of it.
pub fn parse_row_cells_at(
    line_text: &str,
    line_start_offset: usize,
    index: &SourceIndex,
) -> RowCells {
    let (inner, inner_start_byte) = inner_row(line_text);
    let inner_start = utf16_index(line_text, inner_start_byte);

    let mut cells = Vec::new();
    let mut cell_spans = Vec::new();
    let mut cursor = 0usize;
    for seg in inner.split('|') {
        let trimmed = java_strip(seg);
        let leading = utf16_len(seg) - utf16_len(java_strip_leading(seg));
        let abs_start = line_start_offset + inner_start + cursor + leading;
        cell_spans.push(index.span(abs_start, abs_start + utf16_len(trimmed)));
        cells.push(trimmed.to_string());
        cursor += utf16_len(seg) + 1; // +1 for the '|' delimiter
    }
    RowCells { cells, cell_spans }
}

/// The number of cells [`parse_row_cells`] finds in `line_text`.
pub(crate) fn column_count(line_text: &str) -> usize {
    inner_row(line_text).0.split('|').count()
}

/// The row without its indentation and without the one outer pipe each end may
/// have, and the byte offset it starts at.
fn inner_row(line_text: &str) -> (&str, usize) {
    let unindented = java_strip_leading(line_text);
    let rest = unindented.strip_prefix('|').unwrap_or(unindented);
    let start = line_text.len() - rest.len();
    let inner = java_strip_trailing(rest);
    (inner.strip_suffix('|').unwrap_or(inner), start)
}
