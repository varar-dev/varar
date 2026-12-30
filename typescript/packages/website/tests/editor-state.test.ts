import { expect, test } from 'vitest'
import {
  currentSay,
  factsOf,
  fileKey,
  formatPin,
  holds,
  isDone,
  matchingVersion,
  parsePin,
  pinOf,
  type SaySpec,
  scriptProblems,
  startAnswers,
  startProblems,
  startSay,
} from '../src/lib/editor-state.ts'

test('the oath is called oath, other files go by their name', () => {
  expect(fileKey('file:///discounts.md')).toBe('oath')
  expect(fileKey('file:///src/store.ts')).toBe('store')
  expect(fileKey('file:///src/varar/discounts.steps.ts')).toBe('discounts')
})

test('text equal to a version, trailing whitespace aside, is that version', () => {
  const versions = [
    { id: 'one', doc: 'a\n' },
    { id: 'two', doc: 'b' },
  ]
  expect(matchingVersion(versions, 'b\n\n')).toBe('two')
  expect(matchingVersion(versions, 'a b')).toBeUndefined()
})

const state = {
  result: 'kept',
  examples: 2,
  drift: false,
  versions: { oath: 'single use' },
} as const

test('the run, the open tab and the answers are one flat record', () => {
  expect(factsOf(state, 'store.ts', { prediction: 'broken' })).toEqual({
    result: 'kept',
    examples: '2',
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
  say({ ask: 'flaw', answers: ['yes', 'no'] }),
  say({ until: { result: 'broken' } }),
  say({ until: { result: 'kept' } }),
  say({}),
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

const files = [
  { name: 'discounts.md', isOath: true, versions: ['a', 'b'] },
  { name: 'steps.ts', isOath: false, versions: [] },
]

test('a script the editor can follow has no problems', () => {
  expect(
    scriptProblems(
      [
        say({ ask: 'flaw', answers: ['yes', 'no'] }),
        say({
          until: { oath: 'a', result: 'broken' },
          whens: [{ flaw: 'yes' }],
          hints: [{}, { apply: 'a' }],
        }),
        say({ file: 'steps.ts', until: { tab: 'steps.ts' } }),
        say({ whens: [{ drift: 'true' }] }),
      ],
      files,
    ),
  ).toEqual([])
})

test('a hint types into the file it names, which must have that version', () => {
  const edit = { until: { result: 'kept' } }
  expect(
    scriptProblems(
      [
        say({ ...edit, hints: [{ apply: 'a', file: 'discounts.md' }] }),
        say({ ...edit, hints: [{ apply: 'a', file: 'steps.ts' }] }),
        say({ ...edit, hints: [{ apply: 'a', file: 'nope.ts' }] }),
        say({ hints: [{ file: 'steps.ts' }] }),
      ],
      files,
    ),
  ).toEqual([
    '<Say> 2: <Hint apply="a">: steps.ts has no such version',
    '<Say> 3: <Hint apply="a">: no file "nope.ts"',
    '<Say> 4: <Hint file="steps.ts"> has no apply',
  ])
})

test('a script that would get stuck or point at nothing is reported', () => {
  expect(
    scriptProblems(
      [
        say({ file: 'nope.ts', ask: 'tab', answers: ['x'] }),
        say({}),
        say({ until: { oath: 'typo', shop: 'x' }, answers: ['x'] }),
        say({ file: 'steps.ts', until: { result: 'kept' }, hints: [{ apply: 'a' }] }),
        say({ ask: 'q', until: { result: 'kept' }, answers: ['x', 'y'], whens: [{ q: 'z' }] }),
      ],
      files,
    ),
  ).toEqual([
    '<Say> 1: no file "nope.ts" (have: discounts.md, steps.ts)',
    '<Say> 1: asks "tab" with fewer than two <Answer>s',
    '<Say> 1: ask="tab" is already the name of something in the editor',
    '<Say> 2: has neither ask nor until, so the pair would never get past it',
    '<Say> 3: has <Answer>s but no ask',
    '<Say> 3: until: "oath" is never "typo" (it can be: a, b)',
    '<Say> 3: until asks about "shop", which is none of: result, examples, drift, tab, oath, tab, q',
    '<Say> 3: waits for an edit, so its last <Hint> must have apply ("type it for me")',
    '<Say> 4: <Hint apply="a">: steps.ts has no such version',
    '<Say> 5: has both ask and until: choose one',
    '<Say> 5: <When>: "q" is never "z" (it can be: x, y)',
  ])
})

const named = [
  say({ ask: 'flaw', answers: ['yes', 'no'] }),
  say({ id: 'change-oath', until: { result: 'broken' } }),
  say({ id: 'done' }),
]

test('a start names the <Say> to begin on by its id or its ask', () => {
  expect(startSay(named, {})).toBe(0)
  expect(startSay(named, { say: 'flaw' })).toBe(0)
  expect(startSay(named, { say: 'change-oath', oath: 'b' })).toBe(1)
  expect(startSay(named, { say: 'done' })).toBe(2)
})

test('the answers a start gives are the ones to questions of the script', () => {
  expect(startAnswers(named, { say: 'done', oath: 'b', flaw: 'no' })).toEqual({ flaw: 'no' })
})

test('a start that names what the editor does not have is reported', () => {
  expect(startProblems({ say: 'change-oath', oath: 'b', flaw: 'no' }, named, files)).toEqual([])
  expect(startProblems({ say: 'nope', oath: 'c', flaw: 'maybe', shop: 'x' }, named, files)).toEqual(
    [
      'start: "say" cannot be "nope" (it can be: flaw, change-oath, done)',
      'start: "oath" cannot be "c" (it can be: a, b)',
      'start: "flaw" cannot be "maybe" (it can be: yes, no)',
      'start sets "shop", which is none of: say, oath, flaw',
    ],
  )
})

test('two <Say>s cannot go by the same name', () => {
  const clash = [say({ id: 'flaw', until: { result: 'kept' } }), ...named, say({ id: 'done' })]
  expect(scriptProblems(clash, files).filter((p) => p.includes('already'))).toEqual([
    '<Say> 2: "flaw" is already the name of another <Say>',
    '<Say> 5: "done" is already the name of another <Say>',
  ])
})

test('a pin is where a tutorial stands, written as an address', () => {
  const pin = pinOf(named[1], { oath: 'b' }, { flaw: 'no' }, 'steps.ts')
  expect(pin).toEqual({ say: 'change-oath', oath: 'b', flaw: 'no', tab: 'steps.ts' })
  expect(formatPin(pin)).toBe('say=change-oath&oath=b&flaw=no&tab=steps.ts')
  expect(parsePin(`#${formatPin(pin)}`)).toEqual(pin)
})

test('an address without a pin has none', () => {
  expect(parsePin('')).toBeUndefined()
  expect(parsePin('#a-heading')).toBeUndefined()
})
