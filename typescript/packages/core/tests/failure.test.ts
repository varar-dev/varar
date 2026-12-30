import { expect, test } from 'vitest'
import { CellMismatchError, ReturnShapeError, textMismatch } from '../src/cell-diff.ts'
import { compareDocString } from '../src/doc-string-diff.ts'
import { toFailure } from '../src/failure.ts'
import { spanFromOffsets } from '../src/span.ts'

test('toFailure extracts cells from a CellMismatchError', () => {
  const source = 'a | 5 |'
  const err = new CellMismatchError([textMismatch('n', spanFromOffsets(source, 4, 5), '5', '4')])
  const f = toFailure(err, 'oath.md', 3)
  expect(f.cells).toEqual([{ from: 4, to: 5, actual: '4', replacement: '4' }])
  expect(typeof f.message).toBe('string')
  expect(typeof f.stack).toBe('string')
})

test('toFailure extracts a doc-string mismatch as a cell', () => {
  const source = 'Hello!\n'
  const diff = compareDocString('Goodbye!\n', 'Hello!\n', spanFromOffsets(source, 0, 7))
  const f = toFailure(new CellMismatchError([diff!]), 'oath.md', 3)
  expect(f.cells).toEqual([{ from: 0, to: 7, actual: '"Goodbye!\\n"', replacement: 'Goodbye!\n' }])
})

test('toFailure leaves cells undefined for a plain error or ReturnShapeError', () => {
  expect(toFailure(new Error('nope'), 'oath.md', 3).cells).toBeUndefined()
  expect(toFailure(new ReturnShapeError('bad'), 'oath.md', 3).cells).toBeUndefined()
})

test('toFailure reads the failing line from an injected stack frame, else falls back', () => {
  const err = new Error('boom')
  err.stack = 'Error: boom\n    at handler (steps.ts:1:1)\n    at step (docs/a.md:12:3)'
  expect(toFailure(err, 'docs/a.md', 99).line).toBe(12)

  const noFrame = new Error('boom')
  noFrame.stack = 'Error: boom\n    at handler (steps.ts:1:1)'
  expect(toFailure(noFrame, 'docs/a.md', 99).line).toBe(99)
})

test('toFailure regex-escapes the oath path (a dot is literal)', () => {
  const err = new Error('boom')
  // 'X' stands in for the dot: if the oath path's `.` were treated as a regex
  // wildcard it would match this frame; escaped, it must not.
  err.stack = 'Error: boom\n    at step (aXmd:7:1)'
  // oathPath "a.md" must NOT match "aXmd"
  expect(toFailure(err, 'a.md', 42).line).toBe(42)
})
