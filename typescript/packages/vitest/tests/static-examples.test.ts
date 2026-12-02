import { expect, test } from 'vitest'
import { discoverStaticExamples, stepRegistry } from '../src/static-examples.ts'

const STEPS = `import { steps } from '@varar/varar'
const { sensor } = steps(() => ({}))
sensor('the answer is {int}', () => 42)
`

test('discovers only examples with matched steps, keyed by the whole paragraph', async () => {
  const source = 'Pure narration, no step.\n\nSo the answer is 42, obviously.\n'
  const examples = await discoverStaticExamples({
    oathPath: 'varar/deep.md',
    source,
    stepFiles: [{ path: '/abs/deep.steps.ts', source: STEPS }],
  })
  expect(examples).toEqual([
    {
      name: 'So the answer is 42, obviously',
      key: 'So the answer is 42, obviously',
      line: 3,
      col: 1,
    },
  ])
})

test('matches expressions that use a custom parameter type', async () => {
  const stepSource = `import { steps } from '@varar/varar'
const { sensor } = steps(() => ({})).param('color', /red|green/)
sensor('the light is {color}', () => 'green')
`
  const examples = await discoverStaticExamples({
    oathPath: 'varar/light.md',
    source: 'Right now the light is green.\n',
    stepFiles: [{ path: '/abs/light.steps.ts', source: stepSource }],
  })
  expect(examples).toEqual([
    {
      name: 'Right now the light is green',
      key: 'Right now the light is green',
      line: 1,
      col: 1,
    },
  ])
})

test('returns an empty list when no paragraph matches any step', async () => {
  const examples = await discoverStaticExamples({
    oathPath: 'varar/prose.md',
    source: 'Just words.\n\nMore words.\n',
    stepFiles: [{ path: '/abs/deep.steps.ts', source: STEPS }],
  })
  expect(examples).toEqual([])
})

// Scanning the step files once per transformed oath made loading a project
// cost its oath count times its step files (#130).
test('scans the step files once while they read the same, and again when one changes', async () => {
  const path = '/abs/cache.steps.ts'
  const first = await stepRegistry([{ path, source: STEPS }])
  expect(await stepRegistry([{ path, source: STEPS }])).toBe(first)
  const edited = `${STEPS}sensor('the question is {word}', () => '')\n`
  const rescanned = await stepRegistry([{ path, source: edited }])
  expect(rescanned).not.toBe(first)
  expect(rescanned.steps.map((s) => s.expression)).toEqual([
    'the answer is {int}',
    'the question is {word}',
  ])
})
