import type { Row, Table } from './ast.ts'
import type { Artifact } from './comparator.ts'
import type { Span } from './span.ts'

// One checked column of one header-bound row: the input the comparison needs.
export type RowCheck = {
  readonly column: string
  readonly value: string // the cell text, e.g. "9"
  readonly span: Span // the cell text's source range in the .md
}

// The verdict for one comparison of one CELL — the atomic value a sensor
// checks against the document. A cell is a table cell, a header-bound row's
// cell, or a value captured from a paragraph by an expression parameter; all
// three land here. `column` labels the cell (a header cell's text, or `arg N`
// for an inline capture).
export type CellDiff = {
  readonly column: string
  readonly span: Span
  readonly expected: string
  readonly actual: string
  readonly ok: boolean
  // The raw pre-display values, present on the inline-parameter path (where
  // comparison is deep equality over transformed values). Adapters hand them
  // to their test framework's structural differ; they are never serialized
  // into run results or conformance artifacts.
  readonly expectedValue?: unknown
  readonly actualValue?: unknown
  // True when the parameter type's `format` rendered `actual` — the display
  // pair is document notation, and adapters should prefer it over the raw
  // values in their expected/actual projection.
  readonly formatted?: boolean
  // What a comparator made to show an image mismatch (ADR 0023). The shell
  // writes them; the run result names where.
  readonly artifacts?: ReadonlyArray<Artifact>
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

// Compare a row step's returned object against the row's cells. Only columns
// present on `returned` are checked; the rest are inputs. A non-object return
// (including undefined) checks nothing.
export function compareRow(
  returned: unknown,
  checks: ReadonlyArray<RowCheck>,
): ReadonlyArray<CellDiff> {
  if (returned === null || typeof returned !== 'object') return []
  const obj = returned as Record<string, unknown>
  checkRecordColumns(
    obj,
    checks.map((c) => c.column),
    '',
  )
  const diffs: CellDiff[] = []
  for (const check of checks) {
    if (!(check.column in obj)) continue
    const actual = renderCellValue(obj[check.column])
    diffs.push({
      column: check.column,
      span: check.span,
      expected: check.value,
      actual,
      ok: actual === check.value,
    })
  }
  return diffs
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

// Thrown by the executor when one or more compared CELLS differ — an inline
// capture, a table cell, or a header-bound row's cell. Carries the mismatched
// cells so adapters render/record them.
export class CellMismatchError extends Error {
  readonly cells: ReadonlyArray<CellDiff>
  constructor(cells: ReadonlyArray<CellDiff>) {
    super(cells.map((c) => `${c.column}: expected ${c.expected} but was ${c.actual}`).join('; '))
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

// Compare a whole-table step's returned table against the input table (the
// header row is labels, never compared). `returned` may be an array-of-arrays
// (data rows, positional), which reproduces every column of every row, or an
// array-of-records (keyed by header cell), which checks only the columns each
// record has — so a table can carry columns for people alone, such as a "why"
// column, that no step echoes back (#114). That is the rule a header-bound row
// already follows. Cells compare as exact strings (`String(value) ===
// cellText`). `undefined` → no checks. Type/shape problems throw
// `ReturnShapeError`, including a record key that is no column (a typo would
// otherwise check nothing) and a record with no column at all.
export function compareTable(returned: unknown, input: Table): ReadonlyArray<CellDiff> {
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
  const diffs: CellDiff[] = []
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
      diffs.push({
        column,
        span: row.cellSpans[j] ?? row.span,
        expected,
        actual,
        ok: actual === expected,
      })
    }
  }
  return diffs
}
