import { expect, test } from 'vitest'
import {
  diffExpressions,
  expressionSegments,
  renderExpression,
  renderExpressionForSite,
} from '../src/expression-segments.ts'
import { createRegistry, defineParameterType } from '../src/registry.ts'

test('segments a simple expression with one parameter', () => {
  const r = createRegistry()
  const segs = expressionSegments('I greet {string}', r)
  expect(segs.map((s) => s.kind)).toEqual(['literal', 'param'])
  expect(segs[0]).toMatchObject({ kind: 'literal', text: 'I greet ' })
  expect(segs[1]).toMatchObject({ kind: 'param', name: 'string' })
})

test('segments custom parameter types like {airport}', () => {
  let r = createRegistry()
  r = defineParameterType(r, { name: 'airport', regexp: /[A-Z]{3}/ })
  const segs = expressionSegments('I fly from {airport} to {airport}', r)
  expect(segs.map((s) => s.kind)).toEqual(['literal', 'param', 'literal', 'param'])
  expect(segs.filter((s) => s.kind === 'param').map((s) => (s as { name: string }).name)).toEqual([
    'airport',
    'airport',
  ])
})

test('segments preserve start/end so callers can splice the expression source', () => {
  const r = createRegistry()
  const expr = 'I greet {string}'
  const segs = expressionSegments(expr, r)
  expect(expr.slice(segs[1]!.start, segs[1]!.end)).toBe('{string}')
})

test('diffExpressions reports identical expressions as no changes', () => {
  const r = createRegistry()
  const d = diffExpressions('I greet {string}', 'I greet {string}', r)
  expect(d.paramFates).toEqual([{ kind: 'kept', oldIndex: 0, newIndex: 0, nameUnchanged: true }])
  expect(d.literalChanged).toBe(false)
})

test('diffExpressions detects literal-only changes', () => {
  const r = createRegistry()
  const d = diffExpressions('I greet {string}', 'I welcome {string}', r)
  expect(d.literalChanged).toBe(true)
  expect(d.paramFates).toEqual([{ kind: 'kept', oldIndex: 0, newIndex: 0, nameUnchanged: true }])
})

test('diffExpressions detects an added parameter at the end', () => {
  const r = createRegistry()
  const d = diffExpressions('I greet {string}', 'I greet {string} {int} times', r)
  expect(d.paramFates).toEqual([
    { kind: 'kept', oldIndex: 0, newIndex: 0, nameUnchanged: true },
    { kind: 'added', newIndex: 1, name: 'int' },
  ])
})

test('diffExpressions detects a removed parameter', () => {
  const r = createRegistry()
  const d = diffExpressions('I greet {string} {int} times', 'I greet {string}', r)
  expect(d.paramFates).toEqual([
    { kind: 'kept', oldIndex: 0, newIndex: 0, nameUnchanged: true },
    { kind: 'removed', oldIndex: 1 },
  ])
})

test('diffExpressions reports a type change as kept-but-nameChanged', () => {
  let r = createRegistry()
  r = defineParameterType(r, { name: 'airport', regexp: /[A-Z]{3}/ })
  const d = diffExpressions('I fly to {string}', 'I fly to {airport}', r)
  expect(d.paramFates).toEqual([{ kind: 'kept', oldIndex: 0, newIndex: 0, nameUnchanged: false }])
})

test('renderExpression rebuilds the matched text from a new expression + captured values', () => {
  const r = createRegistry()
  expect(renderExpression('I welcome {string}', ['"world"'], r)).toBe('I welcome "world"')
})

test('renderExpression preserves verbatim values for custom parameter types', () => {
  let r = createRegistry()
  r = defineParameterType(r, { name: 'airport', regexp: /[A-Z]{3}/ })
  expect(renderExpression('I drive from {airport} to {airport}', ['LHR', 'JFK'], r)).toBe(
    'I drive from LHR to JFK',
  )
})

test('renderExpression throws when too few values are supplied', () => {
  const r = createRegistry()
  expect(() => renderExpression('I have {int} cukes and {string}', ['5'], r)).toThrow(/parameter/)
})

test('renderExpression throws when too many values are supplied', () => {
  const r = createRegistry()
  expect(() => renderExpression('I have {int} cukes', ['5', '"oops"'], r)).toThrow(/parameter/)
})

test('an opaque segment knows what it can render as', () => {
  const r = createRegistry()
  const optional = expressionSegments('checkout(s)', r).find((s) => s.kind === 'opaque')
  expect(optional).toMatchObject({ text: '(s)', alternatives: ['s', ''] })
  const alternation = expressionSegments('The/the visitor', r).find((s) => s.kind === 'opaque')
  expect(alternation).toMatchObject({ text: 'The/the', alternatives: ['The', 'the'] })
})

test('renderExpressionForSite keeps the branch the site already used', () => {
  const r = createRegistry()
  const singular = renderExpressionForSite({
    oldExpression: 'sent to {int} checkout(s)',
    oldText: 'sent to 1 checkout',
    newExpression: 'handed {int} checkout(s) to pay',
    values: ['1'],
    registry: r,
  })
  expect(singular).toEqual({ ok: true, text: 'handed 1 checkout to pay' })

  const plural = renderExpressionForSite({
    oldExpression: 'sent to {int} checkout(s)',
    oldText: 'sent to 3 checkouts',
    newExpression: 'handed {int} checkout(s) to pay',
    values: ['3'],
    registry: r,
  })
  expect(plural).toEqual({ ok: true, text: 'handed 3 checkouts to pay' })
})

// The invariant that makes this safe in general rather than for optionals
// alone: a rename must leave every site matching. Here the captured value is a
// quoted string and the new expression wants an {int}, so the rewritten
// sentence would no longer match the step that is about to replace it.
test('renderExpressionForSite refuses a rewrite that would stop matching', () => {
  const r = createRegistry()
  const result = renderExpressionForSite({
    oldExpression: 'I greet {string}',
    oldText: 'I greet "world"',
    newExpression: 'I greet {int}',
    values: ['"world"'],
    registry: r,
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.reason).toContain('would stop it matching')
})

test('renderExpressionForSite refuses a group the old expression never had', () => {
  const r = createRegistry()
  const result = renderExpressionForSite({
    oldExpression: 'sent to {int} checkout',
    oldText: 'sent to 1 checkout',
    newExpression: 'sent to {int} checkout(s)',
    values: ['1'],
    registry: r,
  })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.reason).toContain('cannot tell which way to write')
})

test('renderExpressionForSite renders an expression with no groups at all', () => {
  const r = createRegistry()
  expect(
    renderExpressionForSite({
      oldExpression: 'I greet {string}',
      oldText: 'I greet "world"',
      newExpression: 'I welcome {string}',
      values: ['"world"'],
      registry: r,
    }),
  ).toEqual({ ok: true, text: 'I welcome "world"' })
})
