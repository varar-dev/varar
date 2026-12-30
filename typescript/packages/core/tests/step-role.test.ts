import { expect, test } from 'vitest'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import { emptyWorkspace } from '../src/reference.ts'
import { addStep, createRegistry } from '../src/registry.ts'
import { inferStepRole, type StepKind } from '../src/step-role.ts'

// The role guessed for `selected`, in an oath where `steps` are defined.
function roleOf(
  source: string,
  selected: string,
  steps: Readonly<Record<string, StepKind>> = {},
): StepKind {
  let registry = createRegistry()
  for (const [expression, kind] of Object.entries(steps)) {
    registry = addStep(registry, {
      expression,
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 1,
      kind,
      handler: () => {},
    })
  }
  const doc = parse('a.md', source)
  const planned = plan(doc, registry, emptyWorkspace(), { 'example-without-sensor': 'off' })
  const startOffset = source.indexOf(selected)
  if (startOffset === -1) throw new Error(`"${selected}" is not in the source`)
  return inferStepRole(
    doc,
    planned.examples.map((example) => example.span),
    { startOffset, endOffset: startOffset + selected.length },
  )
}

const FRESH = '# A\n\nI have 100 in my account. I withdraw 40. I have 60 left.\n'

test('the last sentence of a paragraph is a sensor', () => {
  expect(roleOf(FRESH, 'I have 60 left')).toBe('sensor')
})

test('a sentence with another after it is a stimulus, whether a step matches that one or not', () => {
  expect(roleOf(FRESH, 'I have 100 in my account')).toBe('stimulus')
  expect(roleOf(FRESH, 'I withdraw 40')).toBe('stimulus')
  expect(roleOf(FRESH, 'I withdraw 40', { 'I have {int} left': 'sensor' })).toBe('stimulus')
})

test('a sentence after a sensor that is not the last is still a stimulus', () => {
  const source = '# A\n\nI pay 5. The total is 5. I pay 2 more. The total is 7.\n'
  expect(roleOf(source, 'I pay 2 more', { 'The total is {int}': 'sensor' })).toBe('stimulus')
})

test('only the example the selection is in counts, not the rest of the oath', () => {
  const source = '# A\n\nI pay 5. The total is 5.\n\n# B\n\nI pay 7. The total is 7.\n'
  const steps = { 'I pay {int}': 'stimulus', 'The total is {int}': 'sensor' } as const
  expect(roleOf(source, 'The total is 5', { 'I pay {int}': 'stimulus' })).toBe('sensor')
  expect(roleOf(source, 'The total is 5', steps)).toBe('sensor')
})

test('closing punctuation and emphasis after the selection are not a sentence', () => {
  expect(roleOf('# A\n\nI pay 5. *The total is 5*.\n', 'The total is 5')).toBe('sensor')
})

test('a table or a doc string after the selection leaves it last', () => {
  const source = '# A\n\nI pay 5. The receipt is:\n\n| item | price |\n| --- | --- |\n| tea | 5 |\n'
  expect(roleOf(source, 'The receipt is:')).toBe('sensor')
  expect(roleOf(source, 'I pay 5')).toBe('stimulus')
})

test('a list is one example: only its last item ends in a sensor', () => {
  const source = '# A\n\n1. I pay 5.\n2. I pay 2 more.\n3. The total is 7.\n\nAnd that is all.\n'
  expect(roleOf(source, 'I pay 5')).toBe('stimulus')
  expect(roleOf(source, 'I pay 2 more')).toBe('stimulus')
  expect(roleOf(source, 'The total is 7')).toBe('sensor')
})

test('a selection outside every paragraph has nothing after it', () => {
  const doc = parse('a.md', '# A\n\nI pay 5.\n')
  expect(inferStepRole(doc, [], { startOffset: 4, endOffset: 4 })).toBe('sensor')
})
