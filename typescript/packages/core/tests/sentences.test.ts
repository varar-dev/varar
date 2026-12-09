import { expect, test } from 'vitest'
import { blockOffset, splitSentences } from '../src/sentences.ts'

test('splits a paragraph on periods, question marks, exclamation marks', () => {
  const text = 'First sentence. Second one? Third one!'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['First sentence.', 'Second one?', 'Third one!'])
})

test('keeps offsets relative to the input text', () => {
  const text = 'Alpha. Beta.'
  const result = splitSentences(text)
  expect(result).toEqual([
    { text: 'Alpha.', startOffset: 0, endOffset: 6, offsets: [{ textOffset: 0, blockOffset: 0 }] },
    { text: 'Beta.', startOffset: 7, endOffset: 12, offsets: [{ textOffset: 0, blockOffset: 7 }] },
  ])
})

test('does not split inside numeric literals', () => {
  const text = 'The price is $1.50 today.'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['The price is $1.50 today.'])
})

test('does not split on common abbreviations', () => {
  const text = 'Use e.g. coffee. It works.'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['Use e.g. coffee.', 'It works.'])
})

test('treats a blank line as a sentence boundary', () => {
  const text = 'First.\n\nSecond.'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['First.', 'Second.'])
})

test('treats a backtick code span as a single token (no split inside)', () => {
  const text = 'Run `npm test` first. Then `git push`.'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['Run `npm test` first.', 'Then `git push`.'])
})

test('the final sentence does not require a terminator', () => {
  const text = 'Alpha. Beta'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['Alpha.', 'Beta'])
})

test('does not split on terminators inside a double-quoted string', () => {
  const text = 'Alpha "with . and ? inside" beta. Gamma.'
  const result = splitSentences(text)
  // Both `.` and `?` inside the quoted string are no-split zones.
  expect(result.map((s) => s.text)).toEqual(['Alpha "with . and ? inside" beta.', 'Gamma.'])
})

test('a soft line break is a space, not a boundary', () => {
  const text = "Anne's second agent\njoins with the agent link."
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(["Anne's second agent joins with the agent link."])
})

test('the spaces around a soft line break collapse with it', () => {
  const text = 'A list item that\n   wraps here'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['A list item that wraps here'])
})

test('maps sentence offsets past a soft line break back to the block text', () => {
  const text = 'Alpha beta\n  gamma.'
  const [sentence] = splitSentences(text)
  if (!sentence) throw new Error('no sentence')
  expect(sentence.text).toBe('Alpha beta gamma.')
  const gamma = sentence.text.indexOf('gamma')
  expect(text.slice(blockOffset(sentence, gamma), blockOffset(sentence, gamma + 5))).toBe('gamma')
  // The space a line break became maps to where the line break starts.
  expect(blockOffset(sentence, sentence.text.indexOf(' gamma'))).toBe(text.indexOf('\n'))
  expect(sentence.endOffset).toBe(text.length)
})

test('a line ending in two spaces is a hard break, and a boundary', () => {
  const text = 'Given I greet "world"  \nThen the greeting is "Hello, world!"'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual([
    'Given I greet "world"',
    'Then the greeting is "Hello, world!"',
  ])
})

test('a line ending in a backslash is a hard break; the backslash is not text', () => {
  const text = 'First line\\\nSecond line'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['First line', 'Second line'])
  expect(result[1]?.startOffset).toBe(text.indexOf('Second'))
})

test('splits between terminators outside quoted strings, ignoring those inside', () => {
  const text = 'Alpha "with ! inside". Beta "and ? inside"!'
  const result = splitSentences(text)
  expect(result.map((s) => s.text)).toEqual(['Alpha "with ! inside".', 'Beta "and ? inside"!'])
})
