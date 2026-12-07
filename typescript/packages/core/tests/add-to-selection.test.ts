import { describe, expect, it } from 'vitest'
import { addToSelection, selectExamples } from '../src/index.ts'

describe('addToSelection', () => {
  it('appends the example line to an empty file', () => {
    expect(addToSelection('', 'varar/a.md', 'maya borrows')).toBe('varar/a.md\tmaya borrows\n')
  })

  it('appends a whole-oath line when there is no key', () => {
    expect(addToSelection('', 'varar/a.md')).toBe('varar/a.md\n')
  })

  it('keeps comments and adds a missing final newline before appending', () => {
    expect(addToSelection('# smoke\nvarar/a.md\tx', 'varar/b.md', 'y')).toBe(
      '# smoke\nvarar/a.md\tx\nvarar/b.md\ty\n',
    )
  })

  it('leaves a file that already selects the example unchanged', () => {
    const text = 'varar/a.md\tx\r\n'
    expect(addToSelection(text, 'varar/a.md', 'x')).toBe(text)
  })

  it('leaves a file that already selects the whole oath unchanged', () => {
    expect(addToSelection('varar/a.md\n', 'varar/a.md', 'x')).toBe('varar/a.md\n')
  })

  it('writes the line the file selector reads', () => {
    const examples = [
      { oathPath: 'varar/a.md', key: 'x', tags: [] },
      { oathPath: 'varar/a.md', key: 'y', tags: [] },
    ]
    const text = addToSelection('', 'varar/a.md', 'y')
    expect(selectExamples({ select: 'file', path: 'smoke.txt', text }, examples)).toEqual([
      examples[1],
    ])
  })
})
