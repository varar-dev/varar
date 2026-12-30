import { hashSource } from './hash.ts'
import type { OathResults } from './result.ts'

// Accepting a mismatch (ADR 0024): what the oath would have to become for the
// cells a run found wrong to pass. Pure — the shell reads the sources, applies
// the edits and copies the files.

// Replace the text between two offsets of a document.
export type AcceptEdit = {
  readonly path: string
  readonly from: number
  readonly to: number
  readonly text: string
}

// Copy a file the run produced over the image the oath points at. Both paths
// are relative to the directory `oathPath` is relative to, POSIX separators.
export type AcceptCopy = { readonly from: string; readonly to: string }

// A mismatched cell that cannot be accepted, and why.
export type AcceptSkip = {
  readonly path: string
  readonly from: number
  readonly to: number
  readonly reason: string
}

export type AcceptPlan = {
  readonly edits: ReadonlyArray<AcceptEdit>
  readonly copies: ReadonlyArray<AcceptCopy>
  readonly skipped: ReadonlyArray<AcceptSkip>
}

// Which mismatches to accept; every one when omitted. `line` picks the
// examples with a step on that 1-based line of the oath. `path` with
// `from`/`to` picks the cells that overlap that range of that document.
export type AcceptSelection =
  | { readonly line: number }
  | { readonly path: string; readonly from: number; readonly to: number }

export const STALE = 'the document changed since the run'
export const NO_REPLACEMENT = 'the run did not say how the oath writes this value'
export const OUTSIDE = 'the image is not a file in the project'

// `sources` answers a document's current text by its path (the oath's, or a
// referenced one's), or undefined when it cannot be read.
export function planAccept(
  results: OathResults,
  sources: (path: string) => string | undefined,
  select?: AcceptSelection,
): AcceptPlan {
  const edits = new Map<string, AcceptEdit>()
  const copies = new Map<string, AcceptCopy>()
  const skipped = new Map<string, AcceptSkip>()

  for (const example of results.examples) {
    const failure = example.failure
    if (!failure?.cells) continue
    if (select && 'line' in select && !example.lines.includes(select.line)) continue

    // A failure's offsets are in one document: the oath, or the one a
    // reference block spliced the failing step in from (ADR 0016).
    const path = failure.docPath ?? results.oathPath
    const hash =
      failure.docPath === undefined
        ? results.sourceHash
        : results.documents?.find((d) => d.path === failure.docPath)?.sourceHash
    const source = sources(path)
    const fresh = source !== undefined && hash !== undefined && hashSource(source) === hash

    for (const cell of failure.cells) {
      if (select && 'path' in select) {
        if (select.path !== path || cell.to < select.from || cell.from > select.to) continue
      }
      const key = `${path}:${cell.from}:${cell.to}`
      const skip = (reason: string) =>
        skipped.set(key, { path, from: cell.from, to: cell.to, reason })
      if (!fresh || source === undefined) {
        skip(STALE)
      } else if (cell.mediaType !== undefined) {
        // An image: the cell's span is its target, as the oath writes it.
        const to = resolveTarget(path, source.slice(cell.from, cell.to))
        if (to === undefined) skip(OUTSIDE)
        else copies.set(key, { from: cell.actual, to })
      } else if (cell.replacement === undefined) {
        skip(NO_REPLACEMENT)
      } else if (!edits.has(key)) {
        edits.set(key, { path, from: cell.from, to: cell.to, text: cell.replacement })
      }
    }
  }
  return {
    edits: [...edits.values()],
    copies: [...copies.values()],
    skipped: [...skipped.values()],
  }
}

// An image target against the directory of the document that holds it, as a
// path relative to the project — or undefined when it leaves the project.
function resolveTarget(docPath: string, target: string): string | undefined {
  if (target.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(target)) return undefined
  const out = docPath.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') out.push(part)
    else if (out.pop() === undefined) return undefined
  }
  return out.length === 0 ? undefined : out.join('/')
}

// Apply one document's edits to its text. The edits of a plan never overlap.
export function applyEdits(source: string, edits: ReadonlyArray<AcceptEdit>): string {
  return [...edits]
    .sort((a, b) => b.from - a.from)
    .reduce((text, e) => text.slice(0, e.from) + e.text + text.slice(e.to), source)
}
