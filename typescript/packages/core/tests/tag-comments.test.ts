import { expect, test } from 'vitest'
import { parse } from '../src/parse.ts'
import { tagsOf } from '../src/structurer.ts'

// ADR 0020 §4: HTML comment blocks and tag comments.

test('a comment whose whole content is @name tokens is a tag comment', () => {
  expect(tagsOf(' @browser  @smoke ')).toEqual(['browser', 'smoke'])
  expect(tagsOf('@a-1')).toEqual(['a-1'])
})

test('any other comment is not', () => {
  expect(tagsOf('')).toBeUndefined()
  expect(tagsOf('@browser and more')).toBeUndefined()
  expect(tagsOf('@Browser')).toBeUndefined()
  expect(tagsOf('@-x')).toBeUndefined()
  expect(tagsOf('a note')).toBeUndefined()
})

test('a comment is its own block: it interrupts a paragraph and leaves the key', () => {
  const doc = parse('x.md', '# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n')
  expect(doc.examples).toHaveLength(1)
  expect(doc.examples[0]?.tags).toEqual(['a'])
  const body = doc.examples[0]?.body[0]
  expect(body && 'text' in body ? body.text : '').toBe('I add 1.\nI add 2.')
})

test('a multi-line comment ends on the line holding -->', () => {
  const doc = parse('x.md', '<!--\n@a\n@b\n-->\nText.\n')
  expect(doc.tagComments).toHaveLength(1)
  expect(doc.tagComments[0]?.tags).toEqual(['a', 'b'])
  expect(doc.examples[0]?.tags).toEqual(['a', 'b'])
})

test('text after --> on its line makes the comment more than tags', () => {
  const doc = parse('x.md', '<!-- @a --> trailing\n\nText.\n')
  expect(doc.tagComments).toEqual([])
})

test('a tag comment above the first heading tags candidates above and below it', () => {
  const doc = parse('x.md', 'Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n')
  expect(doc.tagComments[0]?.target).toBe('oath')
  expect(doc.examples.map((e) => e.tags)).toEqual([['all'], ['all'], ['all']])
})

test('a section tag ends where a heading of the same level starts', () => {
  const doc = parse('x.md', '# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n')
  expect(doc.examples.map((e) => e.tags)).toEqual([['s'], []])
})
