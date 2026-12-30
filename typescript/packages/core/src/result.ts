// One mismatched CELL as a source-offset range plus the runtime value.
// `from`/`to` are absolute source offsets (== CodeMirror positions); `to` is
// exclusive.
export type CellFailure = {
  readonly from: number
  readonly to: number
  readonly actual: string
  // The exact text to put between `from` and `to` for the cell to pass (ADR
  // 0024). Absent when the producer cannot say it in the oath's notation, and
  // for a file, which is accepted by copying it.
  readonly replacement?: string
  // Present when the cell is a file (an image, ADR 0023): `actual` is then the
  // path of the file the producer wrote, of this media type — what the file in
  // the oath would have to be. Paths are relative to the directory `oathPath`
  // is relative to, POSIX separators.
  readonly mediaType?: string
  // How the two sides differ, when the producer has more to say than `actual`:
  // a line for a person, and optionally a file that shows it.
  readonly difference?: {
    readonly summary: string
    readonly path?: string
    readonly mediaType?: string
  }
}

// What failed: a step's failure, or a release error (ADR 0021). A release
// error has no step and no source span, so its `line` is the example's first
// line and it has no `cells`, `anchor` or `docPath`.
export type FailurePayload = {
  readonly line: number
  readonly message: string
  readonly stack: string
  // every mismatched cell: table, header-bound row, inline capture or doc string
  readonly cells?: ReadonlyArray<CellFailure>
  // Where the failure points in the source (the failureAnchor rule): the
  // failing step's match span, or the first mismatched cell's span. This is
  // what lets a renderer underline the step that failed rather than the whole
  // line it sits on. Offsets, `to` exclusive, like CellFailure. Optional for
  // the same reason `cells` is: a result written by a port (or a release) that
  // doesn't record it still reads, and falls back to `line`.
  readonly anchor?: { readonly from: number; readonly to: number }
  // The document `line`, `cells` and `anchor` are offsets INTO. Absent — the
  // overwhelming majority — means the oath itself. Present only when the
  // failing step was spliced in from another oath by a reference block (ADR
  // 0016): its spans belong to that document, and a renderer that placed them
  // in this one would underline whatever text happened to sit at those
  // offsets. Its current hash is in `documents`.
  readonly docPath?: string
}

export type ExampleResult = {
  readonly name: string
  // `failed` when the example has a `failure` or any `releaseFailures`.
  // `skipped` when the run picked a group the example is not in (ADR 0020):
  // it did not run, and has neither.
  readonly status: 'passed' | 'failed' | 'skipped'
  // 1-based source lines of this example's steps (the line-wash anchors).
  readonly lines: ReadonlyArray<number>
  // What failed in the example's steps. Absent when they passed — also when
  // only releasing the state failed.
  readonly failure?: FailurePayload
  // Errors raised while releasing the example's state (ADR 0021), reported in
  // addition to `failure`, never instead of it. Absent when there were none.
  readonly releaseFailures?: ReadonlyArray<FailurePayload>
}

// The persisted run result for one oath file. The `.varar/<oath>.json` file IS a
// serialized OathResults.
export type OathResults = {
  readonly version: 3
  // The group the run picked with VARAR_GROUP (ADR 0020). Absent when it ran
  // every example.
  readonly group?: string
  readonly oathPath: string // POSIX separators, relative to cwd
  readonly sourceHash: string // hashSource(oath source) at run time
  // Every OTHER document this run's steps came from — the oaths a reference
  // block pulled steps in from (ADR 0016), with their hashes as run. A consumer
  // drops a failure whose document has moved on, exactly as it does for the
  // oath's own `sourceHash`. Absent when no step was spliced in, which is the
  // common case.
  readonly documents?: ReadonlyArray<{ readonly path: string; readonly sourceHash: string }>
  readonly examples: ReadonlyArray<ExampleResult>
}
