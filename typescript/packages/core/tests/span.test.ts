import { expect, test } from 'vitest'
import { lineIndex, spanAt, spanFromOffsets } from '../src/span.ts'

test('spanFromOffsets computes line and column for a single-line source', () => {
  const source = 'hello world'
  const span = spanFromOffsets(source, 6, 11)
  expect(span).toEqual({
    startOffset: 6,
    endOffset: 11,
    startLine: 1,
    startCol: 7,
    endLine: 1,
    endCol: 12,
  })
})

test('spanFromOffsets handles multi-line sources', () => {
  const source = 'line one\nline two\nline three'
  // 'two' starts at offset 14, ends at 17
  const span = spanFromOffsets(source, 14, 17)
  expect(span).toEqual({
    startOffset: 14,
    endOffset: 17,
    startLine: 2,
    startCol: 6,
    endLine: 2,
    endCol: 9,
  })
})

test('spanFromOffsets handles a range crossing a newline', () => {
  const source = 'ab\ncd'
  // From offset 1 ('b') to 4 ('d')
  const span = spanFromOffsets(source, 1, 4)
  expect(span).toEqual({
    startOffset: 1,
    endOffset: 4,
    startLine: 1,
    startCol: 2,
    endLine: 2,
    endCol: 2,
  })
})

// The definition the line index must agree with: walk from the first character,
// counting newlines. Every span cost a walk like this until parsing a long oath
// took minutes (varar-dev/varar#130); the index answers the same question by
// binary search.
function walk(source: string, offset: number): { line: number; col: number } {
  let line = 1
  let col = 1
  for (let i = 0; i < offset; i++) {
    if (source.charCodeAt(i) === 0x0a) {
      line++
      col = 1
    } else {
      col++
    }
  }
  return { line, col }
}

test.each([
  ['empty', ''],
  ['no newline', 'one line'],
  ['trailing newline', 'a\nb\n'],
  ['leading and consecutive newlines', '\n\nab\n\n\ncd'],
  ['CRLF line endings', 'a\r\nbc\r\n'],
  ['astral characters, counted as two UTF-16 units', 'a😀b\n😀😀\nc'],
])('spanAt agrees with a walk from the start at every offset: %s', (_name, source) => {
  const lines = lineIndex(source)
  // One past the end too: a span may end there.
  for (let offset = 0; offset <= source.length + 1; offset++) {
    const { line, col } = walk(source, offset)
    expect(spanAt(lines, offset, offset)).toEqual({
      startOffset: offset,
      endOffset: offset,
      startLine: line,
      startCol: col,
      endLine: line,
      endCol: col,
    })
  }
})
