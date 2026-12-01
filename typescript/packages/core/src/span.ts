export type Span = {
  readonly startOffset: number
  readonly endOffset: number
  readonly startLine: number
  readonly startCol: number
  readonly endLine: number
  readonly endCol: number
}

// The offset at which each line of a source starts, ascending; entry 0 is
// always 0. Built once per source (`lineIndex`) so that every span taken from
// it costs a binary search instead of a walk from the first character — a walk
// per span made parsing quadratic in the length of the oath.
export type LineIndex = ReadonlyArray<number>

export function lineIndex(source: string): LineIndex {
  const starts = [0]
  for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
    starts.push(i + 1)
  }
  return starts
}

export function spanAt(lines: LineIndex, startOffset: number, endOffset: number): Span {
  const start = lineCol(lines, startOffset)
  const end = lineCol(lines, endOffset)
  return {
    startOffset,
    endOffset,
    startLine: start.line,
    startCol: start.col,
    endLine: end.line,
    endCol: end.col,
  }
}

// One span from a source nobody has indexed. Anything taking more than a
// handful of spans from the same source should build a `lineIndex` once and
// call `spanAt`.
export function spanFromOffsets(source: string, startOffset: number, endOffset: number): Span {
  return spanAt(lineIndex(source), startOffset, endOffset)
}

// 1-based line and column of `offset`: the last line starting at or before it.
// A newline belongs to the line it ends, so the offset just past it is column 1
// of the next line.
function lineCol(lines: LineIndex, offset: number): { line: number; col: number } {
  let lo = 0
  let hi = lines.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if ((lines[mid] ?? 0) <= offset) lo = mid
    else hi = mid - 1
  }
  return { line: lo + 1, col: Math.max(offset, 0) - (lines[lo] ?? 0) + 1 }
}
