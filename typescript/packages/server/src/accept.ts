import {
  type AcceptSelection,
  applyEdits,
  lineIndex,
  type OathResults,
  planAccept,
  spanAt,
} from '@varar/core'

// Accepting a mismatch (ADR 0024), for a caller that owns the files: the MCP
// server. Paths are the run result's — relative to the project root, POSIX
// separators.
export type AcceptIo = {
  // A document's text, or undefined when it cannot be read.
  read(path: string): Promise<string | undefined>
  write(path: string, text: string): Promise<void>
  // Copy a file, bytes and all, making the directories it needs.
  copy(from: string, to: string): Promise<void>
}

// What accepting did, so nothing is rewritten without being named.
export type AcceptReport = {
  readonly edits: ReadonlyArray<{
    readonly path: string
    readonly line: number
    readonly oldText: string
    readonly newText: string
  }>
  readonly copied: ReadonlyArray<{ readonly from: string; readonly to: string }>
  readonly skipped: ReadonlyArray<{
    readonly path: string
    readonly line: number
    readonly reason: string
  }>
}

export async function acceptMismatches(
  results: OathResults,
  io: AcceptIo,
  select?: AcceptSelection,
): Promise<AcceptReport> {
  // The plan is pure, so every document it may touch is read first.
  const paths = [results.oathPath, ...(results.documents ?? []).map((d) => d.path)]
  const sources = new Map<string, string>()
  for (const path of paths) {
    const text = await io.read(path)
    if (text !== undefined) sources.set(path, text)
  }
  const plan = planAccept(results, (path) => sources.get(path), select)

  const lineOf = (path: string, offset: number): number => {
    const source = sources.get(path)
    return source === undefined ? 0 : spanAt(lineIndex(source), offset, offset).startLine
  }
  const edits = plan.edits.map((e) => ({
    path: e.path,
    line: lineOf(e.path, e.from),
    oldText: (sources.get(e.path) ?? '').slice(e.from, e.to),
    newText: e.text,
  }))
  for (const path of new Set(plan.edits.map((e) => e.path))) {
    const source = sources.get(path)
    if (source === undefined) continue
    await io.write(
      path,
      applyEdits(
        source,
        plan.edits.filter((e) => e.path === path),
      ),
    )
  }
  for (const copy of plan.copies) await io.copy(copy.from, copy.to)
  return {
    edits,
    copied: plan.copies,
    skipped: plan.skipped.map((s) => ({
      path: s.path,
      line: lineOf(s.path, s.from),
      reason: s.reason,
    })),
  }
}
