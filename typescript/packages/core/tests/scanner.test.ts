import { expect, test } from 'vitest'
import type { Table } from '../src/ast.ts'
import { parse } from '../src/parse.ts'
import { scan } from '../src/scanner.ts'

test('scan finds a single h1 heading', () => {
  const blocks = scan('# Hello')
  expect(blocks).toHaveLength(1)
  const h = blocks[0]
  expect(h?.kind).toBe('heading')
  if (h?.kind !== 'heading') throw new Error('not a heading')
  expect(h.level).toBe(1)
  expect(h.text).toBe('Hello')
  expect(h.span).toEqual({
    startOffset: 0,
    endOffset: 7,
    startLine: 1,
    startCol: 1,
    endLine: 1,
    endCol: 8,
  })
})

test('scan finds headings at levels 1..6', () => {
  const source = '# a\n## b\n### c\n#### d\n##### e\n###### f'
  const blocks = scan(source)
  const levels = blocks
    .filter((b) => b.kind === 'heading')
    .map((b) => (b.kind === 'heading' ? b.level : null))
  expect(levels).toEqual([1, 2, 3, 4, 5, 6])
})

test('scan ignores headings with more than 6 hashes', () => {
  const blocks = scan('####### too deep')
  // Treated as a paragraph (or nothing in this scope) — at minimum, not a heading.
  expect(blocks.find((b) => b.kind === 'heading')).toBeUndefined()
})

test('scan strips the optional trailing # marker', () => {
  const blocks = scan('## Hello ##')
  const h = blocks[0]
  if (h?.kind !== 'heading') throw new Error('not a heading')
  expect(h.text).toBe('Hello')
})

test('scan groups consecutive non-blank lines into a single paragraph', () => {
  const source = 'first line\nsecond line\n\nthird line'
  const blocks = scan(source)
  const paragraphs = blocks.filter((b) => b.kind === 'paragraph')
  expect(paragraphs).toHaveLength(2)
  if (paragraphs[0]?.kind !== 'paragraph') throw new Error('expected paragraph')
  expect(paragraphs[0].text).toBe('first line\nsecond line')
  if (paragraphs[1]?.kind !== 'paragraph') throw new Error('expected paragraph')
  expect(paragraphs[1].text).toBe('third line')
})

test('paragraph span covers the full multi-line range', () => {
  const source = 'first line\nsecond line\n\nthird line'
  const blocks = scan(source)
  const p1 = blocks.find((b) => b.kind === 'paragraph')
  if (p1?.kind !== 'paragraph') throw new Error('expected paragraph')
  expect(p1.span.startOffset).toBe(0)
  expect(p1.span.endOffset).toBe('first line\nsecond line'.length)
  expect(p1.span.startLine).toBe(1)
  expect(p1.span.endLine).toBe(2)
})

test('paragraph segmentMap maps text offsets to source offsets', () => {
  const source = '# Heading\n\nhello world'
  const blocks = scan(source)
  const paragraph = blocks.find((b) => b.kind === 'paragraph')
  if (paragraph?.kind !== 'paragraph') throw new Error('expected paragraph')
  // 'hello world' lives at source offset 11 (after '# Heading\n\n')
  expect(paragraph.segmentMap[0]).toEqual({ textOffset: 0, sourceOffset: 11 })
})

test('inline markup is never stripped — block text is the raw source', () => {
  const source = 'Maya borrowed *Emma*, see [docs](https://x.test) and `code`.'
  const blocks = scan(source)
  const paragraph = blocks.find((b) => b.kind === 'paragraph')
  if (paragraph?.kind !== 'paragraph') throw new Error('expected paragraph')
  expect(paragraph.text).toBe(source)
})

test('blockquote text drops the > prefix per line with one segment entry each', () => {
  const source = '> first *line*\n> second line'
  const blocks = scan(source)
  const quote = blocks.find((b) => b.kind === 'blockquote')
  if (quote?.kind !== 'blockquote') throw new Error('expected blockquote')
  expect(quote.text).toBe('first *line*\nsecond line')
  expect(quote.segmentMap).toEqual([
    { textOffset: 0, sourceOffset: 2 },
    { textOffset: 'first *line*\n'.length, sourceOffset: '> first *line*\n> '.length },
  ])
})

test('scan recognizes a fenced code block with info string', () => {
  const source = '# Title\n\n```json\n{ "a": 1 }\n```\n'
  const blocks = scan(source)
  const fence = blocks.find((b) => b.kind === 'fence')
  if (fence?.kind !== 'fence') throw new Error('expected fence')
  expect(fence.info).toBe('json')
  expect(fence.body).toBe('{ "a": 1 }\n')
})

test('scan tolerates a fence with no info string', () => {
  const blocks = scan('```\nplain body\n```')
  const fence = blocks.find((b) => b.kind === 'fence')
  if (fence?.kind !== 'fence') throw new Error('expected fence')
  expect(fence.info).toBe('')
  expect(fence.body).toBe('plain body\n')
})

test('scan does not split paragraphs across a fence', () => {
  const source = 'paragraph above\n\n```\nbody\n```\n\nparagraph below'
  const blocks = scan(source)
  expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'fence', 'paragraph'])
})

test('scan recognizes a GFM table with header + delimiter + rows', () => {
  const source = '| name | age |\n|------|-----|\n| Bob  | 30  |\n| Eve  | 25  |\n'
  const blocks = scan(source)
  const table = blocks.find((b) => b.kind === 'table')
  if (table?.kind !== 'table') throw new Error('expected table')
  expect(table.header.cells).toEqual(['name', 'age'])
  expect(table.rows).toHaveLength(2)
  expect(table.rows[0]?.cells).toEqual(['Bob', '30'])
  expect(table.rows[1]?.cells).toEqual(['Eve', '25'])
})

test('a line that looks like a row but has no following delimiter is a paragraph', () => {
  const blocks = scan('| not | a | table |')
  expect(blocks[0]?.kind).toBe('paragraph')
})

test.each(['---', '***', '___', '----', '* * *'])('recognizes thematic break: %s', (mark) => {
  const blocks = scan(`a\n\n${mark}\n\nb`)
  expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'thematic_break', 'paragraph'])
})

test('scan recognizes unordered list items', () => {
  const blocks = scan('- Given I have 100\n- When I withdraw 40\n- Then I should have 60')
  expect(blocks.map((b) => b.kind)).toEqual(['list_item', 'list_item', 'list_item'])
  const first = blocks[0]
  if (first?.kind !== 'list_item') throw new Error('expected list_item')
  expect(first.ordered).toBe(false)
  expect(first.text).toBe('Given I have 100')
})

test('scan recognizes ordered list items', () => {
  const blocks = scan('1. First step\n2. Second step')
  expect(blocks.map((b) => b.kind)).toEqual(['list_item', 'list_item'])
  const first = blocks[0]
  if (first?.kind !== 'list_item') throw new Error('expected list_item')
  expect(first.ordered).toBe(true)
})

test('scan recognizes blockquotes', () => {
  const blocks = scan('> Given I have 100\n> When I withdraw 40')
  expect(blocks).toHaveLength(1)
  const bq = blocks[0]
  if (bq?.kind !== 'blockquote') throw new Error('expected blockquote')
  expect(bq.text).toBe('Given I have 100\nWhen I withdraw 40')
})

test('table rows expose a source span per cell that slices back to the trimmed cell text', () => {
  const source = `# T

these rows:

| a | bb  |
| - | --- |
| 1 | 222 |`
  const doc = parse('t.md', source)
  const table = doc.examples[0]?.body.find((b) => b.kind === 'table') as Table | undefined
  if (!table) throw new Error('no table parsed')
  const row = table.rows[0]
  if (!row) throw new Error('no row')
  expect(row.cellSpans).toHaveLength(2)
  const slice = (i: number) =>
    source.slice(row.cellSpans[i]!.startOffset, row.cellSpans[i]!.endOffset)
  expect(slice(0)).toBe('1')
  expect(slice(1)).toBe('222')
  // The header row carries cell spans too.
  expect(
    source.slice(table.header.cellSpans[1]!.startOffset, table.header.cellSpans[1]!.endOffset),
  ).toBe('bb')
})

test('a single-column GFM table parses as a table (not paragraphs)', () => {
  const source = `# T

these:

| n |
| - |
| 7 |
| 8 |`
  const doc = parse('t.md', source)
  const table = doc.examples[0]?.body.find((b) => b.kind === 'table') as Table | undefined
  if (!table) throw new Error('single-column table did not parse as a table')
  expect(table.header.cells).toEqual(['n'])
  expect(table.rows.map((r) => r.cells)).toEqual([['7'], ['8']])
  // cellSpans still round-trip for the single column.
  const c = table.rows[0]!.cellSpans[0]!
  expect(source.slice(c.startOffset, c.endOffset)).toBe('7')
})

// GFM makes the outer pipes optional; a row without them is still a row (#250).
test('table rows may omit the leading and trailing pipe', () => {
  const source = [
    '| year | days |',
    '|------|------|',
    '| 2023 | 365  |',
    '| 2024 | 366',
    '2025 | 365 |',
    '1900 | 999',
    '  | 2000 | 366  |',
  ].join('\n')
  const blocks = scan(source)
  expect(blocks).toHaveLength(1)
  const table = blocks[0] as Table
  expect(table.rows.map((r) => r.cells)).toEqual([
    ['2023', '365'],
    ['2024', '366'],
    ['2025', '365'],
    ['1900', '999'],
    ['2000', '366'],
  ])
  const slices = table.rows.map((r) =>
    r.cellSpans.map((s) => source.slice(s.startOffset, s.endOffset)),
  )
  expect(slices).toEqual(table.rows.map((r) => r.cells))
})

test('only one pipe is removed from each end of a row', () => {
  const table = scan('| a | b | c |\n|---|---|---|\n|| x ||')[0] as Table
  expect(table.rows[0]?.cells).toEqual(['', 'x', ''])
})

test.each([
  'year | days\n--- | ---\n2023 | 365',
  '| year | days\n|---|---\n| 2023 | 365',
  'year | days |\n---|---|\n2023 | 365 |',
  '  | year | days |\n  |---|---|\n  | 2023 | 365 |',
])('header and delimiter rows may omit their outer pipes: %j', (source) => {
  const blocks = scan(source)
  expect(blocks.map((b) => b.kind)).toEqual(['table'])
  const table = blocks[0] as Table
  expect(table.header.cells).toEqual(['year', 'days'])
  expect(table.rows.map((r) => r.cells)).toEqual([['2023', '365']])
})

test.each(['some text\n---', 'a | b\n---', 'a | b | c\n--- | ---', '- a | b\n--- | ---'])(
  'text above dashes that are no matching delimiter row is not a table: %j',
  (source) => {
    expect(scan(source).map((b) => b.kind)).not.toContain('table')
  },
)

test('a table without outer pipes ends the paragraph above it', () => {
  const blocks = scan('these years:\nyear | days\n--- | ---\n2023 | 365')
  expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'table'])
})

// ADR 0012: a paragraph hugging a table is a table row, per GFM.
test('a line directly under a table is a row', () => {
  const blocks = scan('| n |\n|---|\n| 7 |\nThen it works.\n\nAfter.')
  expect(blocks.map((b) => b.kind)).toEqual(['table', 'paragraph'])
  expect((blocks[0] as Table).rows[1]?.cells).toEqual(['Then it works.'])
})

test.each(['# h', '- item', '1. item', '> quote', '```', '---', '<!-- @tag -->'])(
  'another block ends the table without a blank line: %j',
  (next) => {
    const blocks = scan(`| n |\n|---|\n| 7 |\n${next}`)
    expect(blocks).toHaveLength(2)
    expect((blocks[0] as Table).rows).toHaveLength(1)
  },
)
