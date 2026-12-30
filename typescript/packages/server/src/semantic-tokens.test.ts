import type { MatchRef } from '@varar/language'
import { describe, expect, it } from 'vitest'
import { SEMANTIC_LEGEND, semanticTokenData } from './semantic-tokens.ts'

function r(sl: number, sc: number, el: number, ec: number) {
  return { start: { line: sl, character: sc }, end: { line: el, character: ec } }
}

describe('semanticTokenData', () => {
  it('emits non-overlapping function/parameter tokens, delta-encoded', () => {
    // source: `I greet "x"` ; whole span = function, inner x = parameter
    const source = 'I greet "x"'
    const matches = [
      {
        oathPath: '/a.md',
        range: r(1, 1, 1, 12), // 0-based 0..11
        paramRanges: [r(1, 10, 1, 11)], // 0-based char 9
        paramValues: ['x'],
        stepDef: { kind: 'stimulus' },
      } as unknown as MatchRef,
    ]
    const data = semanticTokenData(matches, '/a.md', source)
    expect(data).toEqual([
      0,
      0,
      9,
      0,
      1, // function "I greet \"" (0..9), stimulus
      0,
      9,
      1,
      1,
      1, // parameter "x" (9..10), stimulus
      0,
      1,
      1,
      0,
      1, // function "\"" (10..11), stimulus
    ])
  })

  it('paints headerCellRanges as parameter tokens in the table header row', () => {
    // Line 1: binding paragraph "the dice roll"; line 3: header row "| dice |".
    const source = 'the dice roll\n\n| dice |'
    const matches = [
      {
        oathPath: '/t.md',
        range: r(1, 1, 1, 14),
        paramRanges: [r(1, 5, 1, 9)], // "dice" in the paragraph
        paramValues: ['dice'],
        headerCellRanges: [r(3, 3, 3, 7)], // "dice" in the header row
        stepDef: { kind: 'stimulus' },
      } as unknown as MatchRef,
    ]
    const data = semanticTokenData(matches, '/t.md', source)
    // Last token: the header cell — 2 lines below the paragraph tokens,
    // char 2 (0-based), length 4, type parameter (1), modifier stimulus (bit 0).
    expect(data.slice(-5)).toEqual([2, 2, 4, 1, 1])
  })

  it('returns [] when there are no matches for the file', () => {
    expect(semanticTokenData([], '/a.md', 'hello')).toEqual([])
  })

  it('marks every token of a match with the role of its step', () => {
    // Two one-line steps, each with a one-cell table under it.
    const source = 'I add\n| 2 |\nit is\n| 4 |'
    const match = (line: number, kind: 'stimulus' | 'sensor') =>
      ({
        oathPath: '/r.md',
        range: r(line, 1, line, 6),
        paramRanges: [],
        paramValues: [],
        cellRanges: [r(line + 1, 3, line + 1, 4)],
        stepDef: { kind },
      }) as unknown as MatchRef
    const data = semanticTokenData([match(1, 'stimulus'), match(3, 'sensor')], '/r.md', source)
    expect(data).toEqual([
      ...[0, 0, 5, 0, 1], // "I add": function, stimulus
      ...[1, 2, 1, 1, 1], // "2": parameter, stimulus — a cell the step is given
      ...[1, 0, 5, 0, 2], // "it is": function, sensor
      ...[1, 2, 1, 1, 2], // "4": parameter, sensor — a cell the return is compared with
    ])
  })

  it('legend lists the two roles as modifiers, stimulus first', () => {
    expect(SEMANTIC_LEGEND.tokenModifiers).toEqual(['stimulus', 'sensor'])
  })

  it('legend lists function then parameter', () => {
    expect(SEMANTIC_LEGEND.tokenTypes).toEqual(['function', 'parameter'])
  })
})
