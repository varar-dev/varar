import { expect, test } from 'vitest'
import { parse } from '../src/parse.ts'
import { addStep, createRegistry } from '../src/registry.ts'
import { findSites } from '../src/sites.ts'

const registry = addStep(createRegistry(), {
  expression: 'the payment is captured',
  expressionSourceFile: 'steps.ts',
  expressionSourceLine: 1,
  kind: 'sensor',
  handler: () => {},
})

// #120: what a rename's new expression would match, prose included.
test('finds every place a step matches, in prose as well as in examples', () => {
  const source =
    '# Transfers\n\nA buyer pays once. When the payment is captured, each owner is due.\n\n' +
    '**Maya pays, and the payment is captured.**\n'
  const sites = findSites(parse('t.md', source), registry)
  expect(
    sites.map((s) => [s.span.startLine, source.slice(s.span.startOffset, s.span.endOffset)]),
  ).toEqual([
    [3, 'the payment is captured'],
    [5, 'the payment is captured'],
  ])
})

test('finds nothing where nothing matches', () => {
  expect(findSites(parse('t.md', 'The money clears.'), registry)).toEqual([])
})
