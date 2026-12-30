import type { Row, Table } from './ast.ts'
import type { Span } from './span.ts'

// One checked column of one header-bound row: the input the comparison needs.
export type RowCheck = {
  readonly column: string
  readonly value: string // the cell text, e.g. "9"
  readonly span: Span // the cell text's source range in the .md
}

// One side of a comparison: what is there, and how the oath writes it.
//
// `value` is what was compared. `text` is that value in the oath's notation:
// on the expected side the text the oath has, on the actual side what the oath
// would have to say for the comparison to pass. For a table cell the two are
// the same string; for a parameter `value` is what the parameter type parsed;
// for an image `value` is a file and `text` its path.
export type Side<T> = {
  readonly value: T
  readonly text: string
  // Set when `text` is a best-effort rendering of `value` (JSON) rather than
  // the oath's notation: a parameter whose type has no `format`. An adapter
  // with a structural differ then shows `value` better than `text` does.
  readonly fallback?: true
}

// How the two sides differ, when there is more to say than the two sides
// themselves: a line for a person, and optionally a file that shows it (an
// image with the differing pixels marked — ADR 0023).
export type Difference = {
  readonly summary: string
  readonly file?: FileContent
}

// A file the run produced and the shell is to write: where (relative to the
// workspace root, decided by the core), what, and of what media type.
export type FileContent = {
  readonly path: string
  readonly mediaType: string
  readonly bytes: Uint8Array
}

// One CELL whose two sides differ. A cell is the atomic value a sensor checks
// against the oath: a table cell, a header-bound row's cell, a value captured
// from a paragraph by an expression parameter, a doc string, an image. `label`
// names it (a header cell's text, `cell N` for an inline capture, `doc string`,
// `image`); `span` is where it is in the oath.
export type CellMismatch<T = unknown> = {
  readonly label: string
  readonly span: Span
  readonly expected: Side<T>
  readonly actual: Side<T>
  readonly difference?: Difference
  // The exact text that, put at `span`, would make this cell pass (ADR 0024).
  // Present only when the core knows it is in the oath's own notation: a table
  // cell, a doc string's content, a parameter rendered by its type's `format`.
  // Absent for a fallback rendering, for an image (accepted by copying a
  // file), and for a text the cell cannot hold.
  readonly replacement?: string
}

// A mismatched cell's wire extras, shared by the run result and the conformance
// trace (ADR 0023): the media type when the actual side is a file — `actual` is
// then its path — and how the two sides differ.
export function cellExtras(c: CellMismatch): {
  readonly replacement?: string
  readonly mediaType?: string
  readonly difference?: {
    readonly summary: string
    readonly path?: string
    readonly mediaType?: string
  }
} {
  return {
    ...(c.replacement !== undefined ? { replacement: c.replacement } : {}),
    ...(isFileContent(c.actual.value) ? { mediaType: c.actual.value.mediaType } : {}),
    ...(c.difference
      ? {
          difference: {
            summary: c.difference.summary,
            ...(c.difference.file
              ? { path: c.difference.file.path, mediaType: c.difference.file.mediaType }
              : {}),
          },
        }
      : {}),
  }
}

export const isFileContent = (value: unknown): value is FileContent =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as FileContent).path === 'string' &&
  typeof (value as FileContent).mediaType === 'string' &&
  (value as FileContent).bytes instanceof Uint8Array

// Whether a table cell can hold this text as written: a cell reaches a step
// trimmed, ends at an unescaped `|`, and is one line.
export const fitsTableCell = (text: string): boolean =>
  text === text.trim() && !/[\r\n]/.test(text) && !/(^|[^\\])\|/.test(text)

// A cell compared as text: both sides are the strings themselves.
export function textMismatch(
  label: string,
  span: Span,
  expected: string,
  actual: string,
): CellMismatch<string> {
  return {
    label,
    span,
    expected: { value: expected, text: expected },
    actual: { value: actual, text: actual },
    ...(fitsTableCell(actual) ? { replacement: actual } : {}),
  }
}

// Display rules 2–4 of the mismatch-rendering chain (rule 1, the parameter
// type's `format`, applies only on the inline-parameter path — see
// param-diff.ts): a string as-is, any other primitive stringified, anything
// else as best-effort JSON. The JSON fallback is port-native and deliberately
// outside conformance — bundles that pin an object actual must use `format`.
export function renderCellValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value !== 'object' || value === null) return String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

// Compare a row step's returned object against the row's cells, and answer the
// cells that differ. Only columns present on `returned` are checked; the rest
// are inputs. A non-object return (including undefined) checks nothing.
export function compareRow(
  returned: unknown,
  checks: ReadonlyArray<RowCheck>,
): ReadonlyArray<CellMismatch<string>> {
  if (returned === null || typeof returned !== 'object') return []
  const obj = returned as Record<string, unknown>
  checkRecordColumns(
    obj,
    checks.map((c) => c.column),
    '',
  )
  const mismatches: CellMismatch<string>[] = []
  for (const check of checks) {
    if (!(check.column in obj)) continue
    const actual = renderCellValue(obj[check.column])
    if (actual !== check.value) {
      mismatches.push(textMismatch(check.column, check.span, check.value, actual))
    }
  }
  return mismatches
}

// A returned record checks only the columns it has (#114), so its keys must be
// columns of the table — a misspelt key would otherwise check nothing — and it
// must have at least one, or it checks nothing at all.
function checkRecordColumns(
  record: Record<string, unknown>,
  columns: ReadonlyArray<string>,
  where: string,
): void {
  const unknown = Object.keys(record).find((key) => !columns.includes(key))
  if (unknown !== undefined) {
    throw new ReturnShapeError(`${where}unknown column "${unknown}"`)
  }
  if (!columns.some((column) => column in record)) {
    throw new ReturnShapeError(`${where}returned no column of the table`)
  }
}

// Thrown by the executor when one or more compared CELLS differ. Carries them
// so adapters render/record them.
export class CellMismatchError extends Error {
  readonly cells: ReadonlyArray<CellMismatch>
  constructor(cells: ReadonlyArray<CellMismatch>) {
    super(
      cells
        .map((c) => {
          const how = c.difference ? ` (${c.difference.summary})` : ''
          return `${c.label}: expected ${c.expected.text} but was ${c.actual.text}${how}`
        })
        .join('; '),
    )
    this.name = 'CellMismatchError'
    this.cells = cells
  }
}

export function isCellMismatchError(e: unknown): e is CellMismatchError {
  return e instanceof CellMismatchError
}

// The step returned the wrong TYPE (a non-array where a table was input, a
// string where a doc string was input) or wrong SHAPE (row/column count,
// missing record key, mixed row forms). An author mistake, not a value diff.
export class ReturnShapeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReturnShapeError'
  }
}

// Compare a whole-table step's returned table against the input table, and
// answer the cells that differ (the
// header row is labels, never compared). `returned` may be an array-of-arrays
// (data rows, positional), which reproduces every column of every row, or an
// array-of-records (keyed by header cell), which checks only the columns each
// record has — so a table can carry columns for people alone, such as a "why"
// column, that no step echoes back (#114). That is the rule a header-bound row
// already follows. Cells compare as exact strings (`String(value) ===
// cellText`). `undefined` → no checks. Type/shape problems throw
// `ReturnShapeError`, including a record key that is no column (a typo would
// otherwise check nothing) and a record with no column at all.
export function compareTable(returned: unknown, input: Table): ReadonlyArray<CellMismatch<string>> {
  if (returned === undefined) return []
  if (!Array.isArray(returned)) {
    throw new ReturnShapeError(`expected a table (array of rows), got ${typeof returned}`)
  }
  const columns = input.header.cells
  const dataRows = input.rows
  if (returned.length !== dataRows.length) {
    throw new ReturnShapeError(`expected ${dataRows.length} row(s), got ${returned.length}`)
  }
  const isRecord = (r: unknown): r is Record<string, unknown> =>
    r !== null && typeof r === 'object' && !Array.isArray(r)
  const allArrays = returned.every((r) => Array.isArray(r))
  const allRecords = returned.every(isRecord)
  if (!allArrays && !allRecords) {
    throw new ReturnShapeError('table rows must be all arrays or all objects')
  }
  const mismatches: CellMismatch<string>[] = []
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i] as Row
    const ret = returned[i]
    if (allRecords) checkRecordColumns(ret as Record<string, unknown>, columns, `row ${i}: `)
    if (allArrays) {
      const cells = ret as ReadonlyArray<unknown>
      if (cells.length !== columns.length) {
        throw new ReturnShapeError(
          `row ${i}: expected ${columns.length} column(s), got ${cells.length}`,
        )
      }
    }
    for (let j = 0; j < columns.length; j++) {
      const column = columns[j] as string
      let actualValue: unknown
      if (allArrays) {
        actualValue = (ret as ReadonlyArray<unknown>)[j]
      } else {
        const rec = ret as Record<string, unknown>
        if (!(column in rec)) continue
        actualValue = rec[column]
      }
      const expected = row.cells[j] ?? ''
      const actual = renderCellValue(actualValue)
      if (actual !== expected) {
        mismatches.push(textMismatch(column, row.cellSpans[j] ?? row.span, expected, actual))
      }
    }
  }
  return mismatches
}
