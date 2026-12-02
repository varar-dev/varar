import { expect, test } from 'vitest'
import { nearMiss } from '../src/diagnostics.ts'
import { findNearMisses } from '../src/near-miss.ts'
import { parse } from '../src/parse.ts'
import { addStep, createRegistry, type Registry } from '../src/registry.ts'

function reg(...expressions: ReadonlyArray<string>): Registry {
  return expressions.reduce(
    (r, expression, i) =>
      addStep(r, {
        expression,
        expressionSourceFile: 'steps.ts',
        expressionSourceLine: i + 1,
        kind: 'stimulus',
        handler: () => {},
      }),
    createRegistry(),
  )
}

const misses = (source: string, registry: Registry) =>
  findNearMisses(parse('v.md', source), registry).map((m) => ({
    text: source.slice(m.span.startOffset, m.span.endOffset),
    expression: m.stepDef.expression,
    fix: m.suggestion?.expression,
  }))

// #118: the sentence opens with the step, capitalised, and silently is prose.
test('a sentence that would match but for its capital letter is a near miss', () => {
  expect(
    misses('The visitor checks out the basket.', reg('the visitor checks out the basket')),
  ).toEqual([
    {
      text: 'The visitor checks out the basket',
      expression: 'the visitor checks out the basket',
      fix: 'The/the visitor checks out the basket',
    },
  ])
})

test('every sentence of a paragraph is checked, not only the first', () => {
  const found = misses(
    'Carol arrives. The coowner "Carol" has bought 4 shares.',
    reg('the coowner {string} has bought {int} shares'),
  )
  expect(found.map((m) => m.text)).toEqual(['The coowner "Carol" has bought 4 shares'])
})

test('a sentence that already matches is not a near miss', () => {
  expect(
    misses('Then the visitor checks out the basket.', reg('the visitor checks out the basket')),
  ).toEqual([])
  // The alternation idiom: the expression already accepts the capital.
  expect(
    misses('The visitor checks out the basket.', reg('The/the visitor checks out the basket')),
  ).toEqual([])
})

test('a match later in the sentence is not a near miss', () => {
  // Lower-casing the first letter changes nothing about a match that starts
  // mid-sentence, so there is nothing near about it.
  expect(misses('Today I withdraw 40.', reg('I withdraw {int}'))).toEqual([])
})

test('an existing alternation gains the capitalised word', () => {
  expect(misses('The visitor leaves.', reg('a/the visitor leaves'))).toEqual([
    {
      text: 'The visitor leaves',
      expression: 'a/the visitor leaves',
      fix: 'The/a/the visitor leaves',
    },
  ])
})

test('no fix is offered when prepending the word would not match', () => {
  // An optional group can't take an alternative in front of it; the near miss
  // is still reported, just without a fix that would not work.
  expect(misses('The visitor leaves.', reg('(the )visitor leaves'))).toEqual([
    { text: 'The visitor leaves', expression: '(the )visitor leaves', fix: undefined },
  ])
  expect(misses('Visitors leave.', reg('visitor(s) leave'))).toEqual([
    { text: 'Visitors leave', expression: 'visitor(s) leave', fix: 'Visitors/visitor(s) leave' },
  ])
})

test('the span locates the sentence in the document, past markup', () => {
  const source = '# Checkout\n\nCarol arrives.\n**The visitor checks out the basket.**'
  const [miss] = findNearMisses(parse('v.md', source), reg('the visitor checks out the basket'))
  expect(miss?.span.startLine).toBe(4)
  expect(source.slice(miss?.span.startOffset, miss?.span.endOffset)).toBe(
    'The visitor checks out the basket',
  )
})

test('the diagnostic is a warning that names the expression and the fix', () => {
  const [withFix] = findNearMisses(parse('v.md', 'The visitor leaves.'), reg('the visitor leaves'))
  const [withoutFix] = findNearMisses(
    parse('v.md', 'The visitor leaves.'),
    reg('(the )visitor leaves'),
  )
  if (!withFix || !withoutFix) throw new Error('expected two near misses')
  const d = nearMiss(withFix)
  expect(d.severity).toBe('warning')
  expect(d.code).toBe('near-miss')
  expect(d.message).toContain('"the visitor leaves"')
  expect(d.message).toContain('"The/the visitor leaves"')
  expect(d.span).toEqual(withFix.span)
  expect(nearMiss(withoutFix).message).toContain('Lower-case the first letter')
})
