import { expect, test } from 'vitest'
import { findHits } from '../src/matcher.ts'
import { addStep, createRegistry, defineParameterType, type Registry } from '../src/registry.ts'
import { candidateSteps, createStepIndex } from '../src/step-index.ts'

function registryOf(...expressions: ReadonlyArray<string>): Registry {
  return expressions.reduce(
    (registry, expression, i) =>
      addStep(registry, {
        expression,
        expressionSourceFile: 'steps.ts',
        expressionSourceLine: i + 1,
        handler: () => {},
      }),
    createRegistry(),
  )
}

function keywords(expression: string): ReadonlyArray<string> {
  return registryOf(expression).steps[0]?.scan.keywords ?? []
}

// Everything a hit says except the step registration itself, so a failure
// prints something readable.
function summary(sentence: string, registry: Registry, indexed: boolean) {
  const index = indexed ? createStepIndex(registry.steps) : undefined
  return findHits(sentence, registry, index).map((h) => ({
    expression: h.expression,
    matchStart: h.matchStart,
    matchEnd: h.matchEnd,
    args: h.args,
    paramSpans: h.paramSpans,
  }))
}

test('a keyword is a literal word with literal text on both sides of it', () => {
  // `I` opens the match and `cukes` closes it: either could be the tail or
  // head of a longer word in the sentence. `have` cannot.
  expect(keywords('I have {int} cukes')).toEqual(['have'])
  expect(keywords('the balance of {word} is {int} euros')).toEqual(['balance', 'of', 'is'])
})

test('a word touching a parameter is not a keyword', () => {
  // `{int}kg` matches inside `5kg`, where the sentence's word is `5kg`.
  expect(keywords('it weighs {int}kg net today')).toEqual(['weighs', 'net'])
})

test('optional and alternative text is not a keyword, nor is the word it is attached to', () => {
  expect(keywords('I have {int} cucumber(s) in my belly')).toEqual(['have', 'in', 'my'])
  expect(keywords('I see a red/green light on the wall')).toEqual([
    'see',
    'a',
    'light',
    'on',
    'the',
  ])
})

test('an expression with no interior word has no keywords', () => {
  expect(keywords('logout')).toEqual([])
  expect(keywords('{int} cukes')).toEqual([])
  expect(keywords('{word} {word}')).toEqual([])
})

test('an escaped character is read as the literal it stands for', () => {
  // `\{` is a literal brace, so `x` has literal text on both sides.
  expect(keywords('set \\{ x \\} now')).toEqual(['x'])
})

test('a step is filed under the keyword fewest other steps share', () => {
  const registry = registryOf(
    'the user opens the page {word}',
    'the user closes the page {word}',
    'logout',
  )
  const index = createStepIndex(registry.steps)
  expect(index.byKeyword).toEqual(
    new Map([
      ['opens', [0]],
      ['closes', [1]],
    ]),
  )
  expect(index.unindexed).toEqual([2])
})

test('only steps sharing a word with the sentence are candidates, in registration order', () => {
  const registry = registryOf(
    'logout',
    'the user opens the page {word}',
    'the user closes the page {word}',
    'the page {word} is open now',
  )
  const index = createStepIndex(registry.steps)
  expect(candidateSteps(index, registry.steps, 'Then the page home is open now.')).toEqual([0, 3])
  expect(candidateSteps(index, registry.steps, 'Nothing relevant here.')).toEqual([0])
})

test('a step is a candidate only when the sentence has all of its keywords', () => {
  const registry = registryOf('the zebra crosses the road {int} times')
  const index = createStepIndex(registry.steps)
  // Filed under one rare word; the sentence has it but not the others.
  expect(candidateSteps(index, registry.steps, 'A zebra and a road.')).toEqual([])
})

// The index must never change what matches. Every expression here pokes at a
// way it could: a word glued to a parameter, an optional, an alternation, an
// escape, case, non-ASCII words, an expression that is a substring of a longer
// word, and expressions with no words at all.
const EXPRESSIONS = [
  'I have {int} cukes',
  'I have {int} cucumber(s) in my belly',
  'I have 5 cukes',
  'it weighs {int}kg net today',
  '{int}kg',
  'log in',
  'logout',
  'I see a red/green light on the wall',
  'the Balance is {int}',
  'the balance is {int}',
  'set \\{ x \\} now',
  'I greet {string} twice over',
  'the café serves {int} crêpes à la carte',
  'the price is {float} € per 😀 unit sold',
  '{word} likes {word}',
  'the book {emph} is on loan',
  'flight {airport} to {airport} is delayed',
  'a_b under_score c_d',
]

const SENTENCES = [
  'Given I have 5 cukes.',
  'I have 5 cukes and I have 7 cucumbers in my belly',
  'I have 1 cucumber in my belly',
  'XI have 5 cukesY',
  'it weighs 5kg net today, about 12kg',
  'blog in here, then log in, then logout and logouts',
  'I see a red light on the wall',
  'I see a green light on the wall',
  'I see a blue light on the wall',
  'the Balance is 3 and the balance is 4',
  'THE BALANCE IS 5',
  'set { x } now',
  'I greet "you. and me" twice over',
  'the café serves 3 crêpes à la carte',
  'the cafe serves 3 crepes a la carte',
  'the price is 1.5 € per 😀 unit sold',
  'Anna likes Bob',
  'the book *Emma* is on loan',
  'flight LHR to CDG is delayed',
  'a_b under_score c_d',
  'have',
  '',
  '   ',
]

test('findHits finds the same hits with the index as by trying every step', () => {
  let registry = createRegistry()
  registry = defineParameterType(registry, { name: 'airport', regexp: /[A-Z]{3}/ })
  for (const [i, expression] of EXPRESSIONS.entries()) {
    registry = addStep(registry, {
      expression,
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: i + 1,
      handler: () => {},
    })
  }
  let total = 0
  for (const sentence of SENTENCES) {
    const tried = summary(sentence, registry, false)
    expect(summary(sentence, registry, true), sentence).toEqual(tried)
    total += tried.length
  }
  // Guard the test itself: the sentences must actually exercise the steps.
  expect(total).toBeGreaterThan(SENTENCES.length)
})

// The scaling this exists for, counted rather than timed so it holds on a busy
// machine: with hundreds of steps, a sentence is tried against the few that
// share a word with it, not against all of them (varar-dev/varar#130).
test('a sentence is tried against a handful of steps however many are registered', () => {
  const nouns = ['invoice', 'order', 'user', 'basket', 'ledger', 'account', 'ticket', 'report']
  const verbs = ['is created with', 'receives', 'is charged', 'is refunded', 'shows', 'rejects']
  const expressions = Array.from(
    { length: 600 },
    (_, i) =>
      `the ${nouns[i % nouns.length]} ${verbs[i % verbs.length]} {int} of kind${i} for {string}`,
  )
  const registry = registryOf(...expressions)
  const index = createStepIndex(registry.steps)

  const sentence = 'Given the report receives 3 of kind7 for "Anna".'
  expect(candidateSteps(index, registry.steps, sentence)).toEqual([7])
  expect(findHits(sentence, registry, index).map((h) => h.expression)).toEqual([expressions[7]])
  expect(candidateSteps(index, registry.steps, 'Narration that matches nothing.')).toEqual([])
})
