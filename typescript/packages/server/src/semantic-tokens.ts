import type { MatchRef } from '@varar/language'

export const SEMANTIC_LEGEND = {
  tokenTypes: ['function', 'parameter'] as const,
  // The role of the step a token belongs to. A stimulus's parameters and
  // cells are what the example feeds the software; a sensor's are what its
  // return is compared against. A modifier rather than a type, so a client
  // that knows neither still paints both the way it always did.
  tokenModifiers: ['stimulus', 'sensor'] as const,
}
const FUNCTION = 0
const PARAMETER = 1
const ROLE_BIT = { stimulus: 1 << 0, sensor: 1 << 1 } as const

type Range = {
  start: { line: number; character: number }
  end: { line: number; character: number }
}

export function semanticTokenData(
  matches: ReadonlyArray<MatchRef>,
  oathPath: string,
  source: string,
): number[] {
  const lines = source.split('\n')
  // per-char kind per line: 0 none, 1 function (step), 2 parameter (wins)
  const kinds: number[][] = lines.map((l) => new Array<number>(l.length).fill(0))
  // per-char modifier bitset: the role of the match whose kind won that char
  const mods: number[][] = lines.map((l) => new Array<number>(l.length).fill(0))

  const paint = (range: Range, kind: number, mod: number): void => {
    for (let line = range.start.line; line <= range.end.line; line++) {
      const row = kinds[line - 1]
      const modRow = mods[line - 1]
      if (!row || !modRow) continue
      const from = line === range.start.line ? range.start.character - 1 : 0
      const to = line === range.end.line ? range.end.character - 1 : row.length
      for (let c = Math.max(0, from); c < Math.min(row.length, to); c++) {
        if (kind >= (row[c] as number)) {
          row[c] = kind
          modRow[c] = mod
        }
      }
    }
  }

  for (const m of matches) {
    if (m.oathPath !== oathPath) continue
    const role = ROLE_BIT[m.stepDef.kind]
    paint(m.range, 1, role)
    for (const p of m.paramRanges) paint(p, 2, role)
    for (const h of m.headerCellRanges ?? []) paint(h, 2, role)
    for (const cell of m.cellRanges ?? []) paint(cell, 2, role)
  }

  const data: number[] = []
  let prevLine = 0
  let prevChar = 0
  for (let li = 0; li < lines.length; li++) {
    const row = kinds[li] as number[]
    const modRow = mods[li] as number[]
    let c = 0
    while (c < row.length) {
      const k = row[c] as number
      if (k === 0) {
        c++
        continue
      }
      const mod = modRow[c] as number
      let end = c + 1
      while (end < row.length && row[end] === k && modRow[end] === mod) end++
      const deltaLine = li - prevLine
      const deltaChar = deltaLine === 0 ? c - prevChar : c
      data.push(deltaLine, deltaChar, end - c, k === 1 ? FUNCTION : PARAMETER, mod)
      prevLine = li
      prevChar = c
      c = end
    }
  }
  return data
}
