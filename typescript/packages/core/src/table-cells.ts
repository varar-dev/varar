import { type LineIndex, type Span, spanAt } from './span.ts'

// Split a `| a | b |` table row into trimmed cells and the source span of
// each cell's trimmed text. The outer pipes and any indentation are optional,
// per GFM. `lineStart` is the row's start offset in the source `lineStarts` indexes.
export function parseRowCells(
  text: string,
  lineStart: number,
  lineStarts: LineIndex,
): { cells: ReadonlyArray<string>; cellSpans: ReadonlyArray<Span> } {
  const { inner, innerStart } = innerRow(text)
  const cells: string[] = []
  const cellSpans: Span[] = []
  let cursor = 0
  for (const seg of inner.split('|')) {
    const trimmed = seg.trim()
    const leading = seg.length - seg.trimStart().length
    const absStart = lineStart + innerStart + cursor + leading
    cells.push(trimmed)
    cellSpans.push(spanAt(lineStarts, absStart, absStart + trimmed.length))
    cursor += seg.length + 1 // +1 for the `|` delimiter
  }
  return { cells, cellSpans }
}

// The number of cells `parseRowCells` finds in `text`.
export function columnCount(text: string): number {
  return innerRow(text).inner.split('|').length
}

// The row without its indentation and without the one outer pipe each end may have.
function innerRow(text: string): { readonly inner: string; readonly innerStart: number } {
  const indent = text.length - text.trimStart().length
  const innerStart = text.startsWith('|', indent) ? indent + 1 : indent
  const rest = text.slice(innerStart).trimEnd()
  return { inner: rest.endsWith('|') ? rest.slice(0, -1) : rest, innerStart }
}
