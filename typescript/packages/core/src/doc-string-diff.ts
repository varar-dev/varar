import { type CellMismatch, ReturnShapeError } from './cell-diff.ts'
import type { Span } from './span.ts'

// The label a doc-string cell carries, so its mismatch
// message reads `doc string: expected … but was …`.
export const DOC_STRING_LABEL = 'doc string'

// Whether a fenced block can hold this content as written: every line ends
// with a newline, and none could be read as the closing fence.
const fitsFence = (content: string): boolean =>
  (content === '' || content.endsWith('\n')) && !/^ {0,3}(```|~~~)/m.test(content)

// Compare a doc-string step's returned string against the fence body content.
// A doc string is ONE CELL, compared whole — exact equality, the body's trailing
// newline included — so a difference is an ordinary cell mismatch and the executor
// throws the same CellMismatchError as any other cell.
//
// Each side's text is JSON-quoted: a doc string routinely differs only in
// whitespace, and bare text would render a missing trailing newline as no
// difference at all.
//
// `undefined` → no check (null). A non-string return is an author mistake →
// ReturnShapeError.
export function compareDocString(
  returned: unknown,
  content: string,
  span: Span,
): CellMismatch<string> | null {
  if (returned === undefined) return null
  if (typeof returned !== 'string') {
    throw new ReturnShapeError(`expected a doc string (string), got ${typeof returned}`)
  }
  if (returned === content) return null
  return {
    label: DOC_STRING_LABEL,
    span,
    expected: { value: content, text: JSON.stringify(content) },
    actual: { value: returned, text: JSON.stringify(returned) },
    ...(fitsFence(returned) ? { replacement: returned } : {}),
  }
}
