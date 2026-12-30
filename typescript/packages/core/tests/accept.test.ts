import { expect, test } from 'vitest'
import { applyEdits, planAccept } from '../src/accept.ts'
import { hashSource } from '../src/hash.ts'
import type { CellFailure, OathResults } from '../src/result.ts'

const OATH = 'The fee is £2.50.\n\n![chart](images/chart.png)\n'
const SHARED = 'I hold 3 books.\n'

const cell = (source: string, text: string, extra: Partial<CellFailure>): CellFailure => ({
  from: source.indexOf(text),
  to: source.indexOf(text) + text.length,
  actual: 'x',
  ...extra,
})

const results = (
  cells: ReadonlyArray<CellFailure>,
  more: Partial<OathResults> = {},
  docPath?: string,
): OathResults => ({
  version: 3,
  oathPath: 'varar/fees.md',
  sourceHash: hashSource(OATH),
  examples: [
    {
      name: 'fee',
      status: 'failed',
      lines: [1, 3],
      failure: { line: 1, message: 'm', stack: 's', cells, ...(docPath ? { docPath } : {}) },
    },
  ],
  ...more,
})

const sources = (path: string) => ({ 'varar/fees.md': OATH, 'varar/shared.md': SHARED })[path]

test('a text cell with a replacement becomes an edit of the oath', () => {
  const plan = planAccept(results([cell(OATH, '£2.50', { replacement: '£3.00' })]), sources)
  expect(plan).toEqual({
    edits: [{ path: 'varar/fees.md', from: 11, to: 16, text: '£3.00' }],
    copies: [],
    skipped: [],
  })
  expect(applyEdits(OATH, plan.edits)).toBe('The fee is £3.00.\n\n![chart](images/chart.png)\n')
})

test('an image cell becomes a copy of the produced file over the target', () => {
  const actual = '.varar/artifacts/varar/fees.md/3-actual.png'
  const plan = planAccept(
    results([cell(OATH, 'images/chart.png', { actual, mediaType: 'image/png' })]),
    sources,
  )
  expect(plan.copies).toEqual([{ from: actual, to: 'varar/images/chart.png' }])
  expect(plan.edits).toEqual([])
})

test('a text cell without a replacement is skipped, with the reason', () => {
  const plan = planAccept(results([cell(OATH, '£2.50', {})]), sources)
  expect(plan.edits).toEqual([])
  expect(plan.skipped).toEqual([
    {
      path: 'varar/fees.md',
      from: 11,
      to: 16,
      reason: 'the run did not say how the oath writes this value',
    },
  ])
})

test('nothing is accepted against a source that changed since the run', () => {
  const plan = planAccept(results([cell(OATH, '£2.50', { replacement: '£3.00' })]), () =>
    OATH.replace('fee', 'charge'),
  )
  expect(plan.edits).toEqual([])
  expect(plan.skipped.map((s) => s.reason)).toEqual(['the document changed since the run'])
})

test('a failure inside a referenced section is an edit of that document', () => {
  const r = results(
    [cell(SHARED, '3', { replacement: '4' })],
    { documents: [{ path: 'varar/shared.md', sourceHash: hashSource(SHARED) }] },
    'varar/shared.md',
  )
  expect(planAccept(r, sources).edits).toEqual([
    { path: 'varar/shared.md', from: 7, to: 8, text: '4' },
  ])
})

test('an image target that leaves the project is skipped', () => {
  const source = '![c](../../chart.png)\n'
  const r = results([cell(source, '../../chart.png', { mediaType: 'image/png' })], {
    sourceHash: hashSource(source),
  })
  expect(planAccept(r, () => source).skipped.map((s) => s.reason)).toEqual([
    'the image is not a file in the project',
  ])
})

test('a selection picks an example by line, or the cells in a range', () => {
  const r = results([
    cell(OATH, '£2.50', { replacement: '£3.00' }),
    cell(OATH, 'images/chart.png', { mediaType: 'image/png' }),
  ])
  expect(planAccept(r, sources, { line: 2 })).toEqual({ edits: [], copies: [], skipped: [] })
  expect(planAccept(r, sources, { line: 3 }).edits).toHaveLength(1)
  const inRange = planAccept(r, sources, { path: 'varar/fees.md', from: 12, to: 12 })
  expect(inRange.edits).toHaveLength(1)
  expect(inRange.copies).toEqual([])
})

test('several edits of one document apply together', () => {
  expect(
    applyEdits('a 1 b 2', [
      { path: 'p', from: 2, to: 3, text: 'one' },
      { path: 'p', from: 6, to: 7, text: 'two' },
    ]),
  ).toBe('a one b two')
})
