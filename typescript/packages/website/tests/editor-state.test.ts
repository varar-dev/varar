import { expect, test } from 'vitest'
import {
  currentSay,
  factsOf,
  fileKey,
  holds,
  isDone,
  matchingVersion,
  phaseAt,
  type SaySpec,
  scriptProblems,
} from '../src/lib/editor-state.ts'

test('the oath is called oath, other files go by their name', () => {
  expect(fileKey('file:///discounts.md')).toBe('oath')
  expect(fileKey('file:///src/store.ts')).toBe('store')
  expect(fileKey('file:///src/varar/discounts.steps.ts')).toBe('discounts')
})

test('text equal to a version, trailing whitespace aside, is that version', () => {
  const versions = [
    { label: 'one', doc: 'a\n' },
    { label: 'two', doc: 'b' },
  ]
  expect(matchingVersion(versions, 'b\n\n')).toBe('two')
  expect(matchingVersion(versions, 'a b')).toBeUndefined()
})

const state = { result: 'kept', drift: false, versions: { oath: 'single use' } } as const

test('the run, the open tab and the answers are one flat record', () => {
  expect(factsOf(state, 'store.ts', { prediction: 'broken' })).toEqual({
    result: 'kept',
    drift: 'false',
    oath: 'single use',
    tab: 'store.ts',
    prediction: 'broken',
  })
  expect(factsOf(undefined, 'discounts.md', {})).toEqual({ tab: 'discounts.md' })
})

test('a condition holds when everything it names holds', () => {
  const facts = factsOf(state, 'store.ts', {})
  expect(holds(facts, {})).toBe(true)
  expect(holds(facts, { result: 'kept', oath: 'single use' })).toBe(true)
  expect(holds(facts, { result: 'broken' })).toBe(false)
  expect(holds(facts, { store: 'keeps' })).toBe(false)
})

const say = (s: Partial<SaySpec>): SaySpec => ({ answers: [], whens: [], hints: [], ...s })
const script = [
  say({ phase: 'use', ask: 'flaw', answers: ['yes', 'no'] }),
  say({ phase: 'modify', until: { result: 'broken' } }),
  say({ until: { result: 'kept' } }),
  say({ phase: 'create' }),
]

test('a question is done when answered, a wait when the editor gets there', () => {
  expect(isDone(script[0] as SaySpec, { tab: 'a' })).toBe(false)
  expect(isDone(script[0] as SaySpec, { tab: 'a', flaw: 'no' })).toBe(true)
  expect(isDone(script[1] as SaySpec, { result: 'broken' })).toBe(true)
  expect(isDone(script[3] as SaySpec, { result: 'kept' })).toBe(false)
})

test('the pair stays on the first thing that is not done, and never goes back', () => {
  expect(currentSay(script, 0, { result: 'kept' })).toBe(0)
  expect(currentSay(script, 0, { result: 'kept', flaw: 'no' })).toBe(1)
  expect(currentSay(script, 1, { result: 'broken', flaw: 'no' })).toBe(2)
  expect(currentSay(script, 2, { result: 'broken', flaw: 'no' })).toBe(2)
  expect(currentSay(script, 2, { result: 'kept', flaw: 'no' })).toBe(3)
  expect(currentSay(script, 3, {})).toBe(3)
})

test('a phase lasts until the next one is named', () => {
  expect(script.map((_, i) => phaseAt(script, i))).toEqual(['use', 'modify', 'modify', 'create'])
})

const files = [
  { name: 'discounts.md', isOath: true, docs: ['is rejected', 'is accepted'], labels: ['a', 'b'] },
  { name: 'steps.ts', isOath: false, docs: ['stimulus()'], labels: [] },
]

test('a script the editor can follow has no problems', () => {
  expect(
    scriptProblems(
      [
        say({ ask: 'flaw', answers: ['yes', 'no'] }),
        say({
          mark: 'is accepted',
          until: { oath: 'a', result: 'broken' },
          whens: [{ flaw: 'yes' }],
          hints: [{}, { mark: 'is accepted' }, { apply: 'a' }],
        }),
        say({ file: 'steps.ts', until: { tab: 'steps.ts' } }),
        say({ whens: [{ drift: 'true' }] }),
      ],
      files,
    ),
  ).toEqual([])
})

test('a script that would get stuck or point at nothing is reported', () => {
  expect(
    scriptProblems(
      [
        say({ file: 'nope.ts', phase: 'play', ask: 'tab', answers: ['x'] }),
        say({}),
        say({ mark: 'no such text', until: { oath: 'typo', shop: 'x' }, answers: ['x'] }),
        say({ file: 'steps.ts', until: { result: 'kept' }, hints: [{ apply: 'a' }] }),
        say({ ask: 'q', until: { result: 'kept' }, answers: ['x', 'y'], whens: [{ q: 'z' }] }),
      ],
      files,
    ),
  ).toEqual([
    '<Say> 1: no file "nope.ts" (have: discounts.md, steps.ts)',
    '<Say> 1: phase "play" is none of: use, modify, create',
    '<Say> 1: asks "tab" with fewer than two <Answer>s',
    '<Say> 1: ask="tab" is already the name of something in the editor',
    '<Say> 2: has neither ask nor until, so the pair would never get past it',
    '<Say> 3: no version of discounts.md contains "no such text"',
    '<Say> 3: has <Answer>s but no ask',
    '<Say> 3: until: "oath" is never "typo" (it can be: a, b)',
    '<Say> 3: until asks about "shop", which is none of: result, drift, tab, oath, tab, q',
    '<Say> 3: waits for an edit, so its last <Hint> must have apply ("type it for me")',
    '<Say> 4: <Hint apply="a">: steps.ts has no such version',
    '<Say> 5: has both ask and until: choose one',
    '<Say> 5: <When>: "q" is never "z" (it can be: x, y)',
  ])
})
