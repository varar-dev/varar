import { expect, test } from 'vitest'
import { isCellMismatchError, ReturnShapeError } from '../src/cell-diff.ts'
import {
  artifactPath,
  type Comparator,
  ComparatorError,
  findComparator,
  type ImageReference,
} from '../src/comparator.ts'
import { toPlanArtifact } from '../src/conformance.ts'
import { type ExecutePorts, executePlan } from '../src/execute.ts'
import { failureArtifacts, toFailure } from '../src/failure.ts'
import { extensionOf, mediaTypeOf } from '../src/media-type.ts'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import { emptyWorkspace } from '../src/reference.ts'
import { buildRegistry, type StepInput } from '../src/registry.ts'

// ADR 0023: an image block is a slot, and the project's comparator decides.

const OATH = '# Chart\n\nSales were 3. The chart looks like this:\n\n![Three bars](img/chart.png)\n'

const step = (expression: string, kind: 'stimulus' | 'sensor', handler: StepInput['handler']) => ({
  expression,
  expressionSourceFile: 's.steps.ts',
  expressionSourceLine: 1,
  kind,
  handler,
})

const sales = step('Sales were {int}', 'stimulus', () => undefined)
const chart = (returned: unknown) => step('The chart looks like this:', 'sensor', () => returned)

async function run(
  source: string,
  steps: ReadonlyArray<StepInput>,
  comparators: ReadonlyArray<{ mediaType: string; compare: Comparator }> = [],
  resolveImage?: ExecutePorts['resolveImage'],
  path = 'varar/chart.md',
): Promise<unknown> {
  const p = plan(parse(path, source), buildRegistry({ parameterTypes: [], steps, comparators }), {
    ...emptyWorkspace(),
  })
  const runs: Array<() => void | Promise<void>> = []
  executePlan(p, {
    reporter: { diagnostic: () => {} },
    sink: { example: (_name, fn) => runs.push(fn) },
    ...(resolveImage ? { resolveImage } : {}),
  })
  try {
    for (const fn of runs) await fn()
    return undefined
  } catch (error) {
    return error
  }
}

test('a paragraph that is only an image is an image block', () => {
  const doc = parse('a.md', 'Look:\n\n![A chart](chart.png "Sales")\n')
  expect(doc.examples).toHaveLength(1)
  expect(doc.examples[0]?.body[1]).toMatchObject({
    kind: 'image',
    alt: 'A chart',
    target: 'chart.png',
    title: 'Sales',
    targetSpan: { startLine: 3, startCol: 12, endCol: 21 },
  })
})

test('an image with words around it, or on a line of a paragraph, stays a paragraph', () => {
  for (const source of ['See ![A chart](chart.png) here.\n', 'Look:\n![A chart](chart.png)\n']) {
    const doc = parse('a.md', source)
    expect(doc.examples.flatMap((ex) => ex.body.map((b) => b.kind))).toEqual(['paragraph'])
  }
})

test('an image block with no paragraph to attach to is an orphan, not an example', () => {
  const doc = parse('a.md', '# Logo\n\n![Logo](logo.svg)\n')
  expect(doc.examples).toHaveLength(0)
  expect(doc.orphanAttachments.map((b) => b.kind)).toEqual(['image'])
})

test('a pointy-bracketed destination is unwrapped', () => {
  const doc = parse('a.md', 'Look:\n\n![A chart](<my chart.png>)\n')
  expect(doc.examples[0]?.body[1]).toMatchObject({
    target: 'my chart.png',
    targetSpan: { startCol: 13, endCol: 25 },
  })
})

test('the media type is told from the target alone', () => {
  expect(mediaTypeOf('chart.png')).toBe('image/png')
  expect(mediaTypeOf('img/Chart.JPG')).toBe('image/jpeg')
  expect(mediaTypeOf('../a/b.svg')).toBe('image/svg+xml')
  expect(mediaTypeOf('chart')).toBeUndefined()
  expect(mediaTypeOf('chart.xyz')).toBeUndefined()
  expect(mediaTypeOf('.png')).toBeUndefined()
  expect(extensionOf('image/jpeg')).toBe('jpg')
  expect(extensionOf('application/x-unknown')).toBe('bin')
})

test('the plan attaches the image to the step before it, resolved against the oath', () => {
  const registry = buildRegistry({ parameterTypes: [], steps: [sales, chart(undefined)] })
  const p = plan(parse('varar/chart.md', OATH), registry, emptyWorkspace())
  const steps = toPlanArtifact(p).examples[0]?.steps ?? []
  expect(steps.map((s) => s.image)).toEqual([
    undefined,
    {
      target: 'img/chart.png',
      path: 'varar/img/chart.png',
      mediaType: 'image/png',
      alt: 'Three bars',
      span: expect.objectContaining({ startLine: 5, startCol: 15 }),
    },
  ])
})

test('the target is a file relative to the oath, and nothing else has a path', () => {
  const uri = (target: string) => {
    const registry = buildRegistry({ parameterTypes: [], steps: [chart(undefined)] })
    const source = `The chart looks like this:\n\n![x](${target})\n`
    const p = plan(parse('varar/deep/chart.md', source), registry, emptyWorkspace())
    return p.examples[0]?.steps[0]?.image?.path
  }
  expect(uri('./images/chart.png')).toBe('varar/deep/images/chart.png')
  expect(uri('../chart.png')).toBe('varar/chart.png')
  for (const target of [
    '/assets/chart.png',
    'https://example.com/chart.png',
    '//example.com/chart.png',
    'data:image/png;base64,AAAA',
    'file:///tmp/chart.png',
  ]) {
    expect(uri(target)).toBeUndefined()
  }
})

test('an image that is not a file beside the oath fails the step it follows', async () => {
  const error = await run(
    'The chart looks like this:\n\n![x](https://example.com/chart.png)\n',
    [chart('x')],
    [{ mediaType: 'image/png', compare: () => {} }],
  )
  expect(error).toBeInstanceOf(ComparatorError)
  expect((error as Error).message).toBe(
    "https://example.com/chart.png is not a file beside the oath: an image block's target must be a relative path, such as ./images/chart.png",
  )
})

test('a matching paragraph after an image continues the example, as after a table', () => {
  const registry = buildRegistry({ parameterTypes: [], steps: [sales, chart(undefined)] })
  const p = plan(parse('a.md', `${OATH}\nSales were 4.\n`), registry, emptyWorkspace())
  expect(p.examples.map((ex) => ex.steps.length)).toEqual([3])
})

test('the comparator gets the image and what the sensor returned, untouched', async () => {
  const returned = new Uint8Array([1, 2, 3])
  const seen: Array<[ImageReference, unknown]> = []
  const error = await run(
    OATH,
    [sales, chart(returned)],
    [{ mediaType: 'image/png', compare: (expected, actual) => void seen.push([expected, actual]) }],
    (path) => `/work/${path}`,
  )
  expect(error).toBeUndefined()
  expect(seen).toEqual([
    [
      {
        target: 'img/chart.png',
        path: '/work/varar/img/chart.png',
        mediaType: 'image/png',
        alt: 'Three bars',
      },
      returned,
    ],
  ])
  expect(seen[0]?.[1]).toBe(returned)
})

test('a mismatch is one cell at the target, carrying the comparator’s artifacts', async () => {
  const diff = { role: 'diff', mediaType: 'image/png', bytes: new Uint8Array([9]) }
  const error = await run(
    OATH,
    [sales, chart('whatever')],
    [
      {
        mediaType: 'image/*',
        compare: async () => ({ actual: '12 of 400 pixels differ', artifacts: [diff] }),
      },
    ],
  )
  if (!isCellMismatchError(error)) throw new Error(`expected a CellMismatchError, got ${error}`)
  expect(error.message).toBe('image: expected img/chart.png but was 12 of 400 pixels differ')
  expect(error.cells).toEqual([
    {
      column: 'image',
      span: expect.objectContaining({ startLine: 5, startCol: 15, endCol: 28 }),
      expected: 'img/chart.png',
      actual: '12 of 400 pixels differ',
      ok: false,
      artifacts: [diff],
    },
  ])
  const failure = toFailure(error, 'varar/chart.md', 3)
  expect(failure.line).toBe(5)
  expect(failure.cells).toEqual([
    {
      from: 65,
      to: 78,
      actual: '12 of 400 pixels differ',
      artifacts: [
        {
          role: 'diff',
          mediaType: 'image/png',
          path: '.varar/artifacts/varar/chart.md/5-diff.png',
        },
      ],
    },
  ])
  expect(failureArtifacts(error, 'varar/chart.md')).toEqual([
    { path: '.varar/artifacts/varar/chart.md/5-diff.png', bytes: diff.bytes },
  ])
  expect(failureArtifacts(new Error('boom'), 'varar/chart.md')).toEqual([])
})

test('an exact media type wins over its wildcard, whatever the order', () => {
  const compare: Comparator = () => undefined
  const all = [
    { mediaType: 'image/*', compare },
    { mediaType: 'image/png', compare },
  ]
  expect(findComparator(all, 'image/png')?.mediaType).toBe('image/png')
  expect(findComparator(all, 'image/gif')?.mediaType).toBe('image/*')
  expect(findComparator(all, 'audio/mpeg')).toBeUndefined()
})

test('a sensor before an image with no comparator registered fails, naming the media type', async () => {
  const error = await run(OATH, [sales, chart('x')])
  expect(error).toBeInstanceOf(ComparatorError)
  expect((error as Error).message).toBe(
    "no comparator is registered for image/png (img/chart.png): Varar compares no images itself — register one with comparator('image/png', …)",
  )
})

test('an image outside the workspace fails the step it follows', async () => {
  const error = await run(
    'The chart looks like this:\n\n![x](../../chart.png)\n',
    [chart('x')],
    [{ mediaType: 'image/png', compare: () => {} }],
  )
  expect(error).toBeInstanceOf(ComparatorError)
  expect((error as Error).message).toBe(
    "../../chart.png is outside the project: an image block's target must be a file beside varar.config.json or below it",
  )
  // Climbing is fine while it stays inside: varar/chart.md → chart.png.
  expect(
    await run(
      'The chart looks like this:\n\n![x](../chart.png)\n',
      [chart('x')],
      [{ mediaType: 'image/png', compare: () => {} }],
    ),
  ).toBeUndefined()
})

test('an image whose extension says nothing fails the step it follows', async () => {
  const error = await run('The chart looks like this:\n\n![x](chart.xyz)\n', [chart('x')])
  expect(error).toBeInstanceOf(ComparatorError)
  expect((error as Error).message).toBe(
    'cannot tell the media type of chart.xyz from its extension',
  )
})

test('the image is a slot: a sensor before one must return something', async () => {
  const error = await run(
    OATH,
    [sales, chart(undefined)],
    [{ mediaType: 'image/png', compare: () => {} }],
  )
  expect(error).toBeInstanceOf(ReturnShapeError)
  expect((error as Error).message).toBe(
    'a sensor with 1 slot(s) must return one value per slot, got nothing',
  )
})

test('with a parameter too, the image is the last of the positional slots', async () => {
  const seen: unknown[] = []
  const error = await run(
    'The chart of 3 sales looks like this:\n\n![x](chart.png)\n',
    [step('The chart of {int} sales looks like this:', 'sensor', (_s, n) => [n, 'the chart'])],
    [{ mediaType: 'image/png', compare: (_expected, actual) => void seen.push(actual) }],
  )
  expect(error).toBeUndefined()
  expect(seen).toEqual(['the chart'])
})

test('a stimulus gets the image as its last argument, and nothing is compared', async () => {
  const seen: unknown[] = []
  const error = await run('Upload this:\n\n![x](photo.jpg)\n', [
    step('Upload this:', 'stimulus', (_state, image) => void seen.push(image)),
  ])
  expect(error).toBeUndefined()
  expect(seen).toEqual([
    { target: 'photo.jpg', path: 'varar/photo.jpg', mediaType: 'image/jpeg', alt: 'x' },
  ])
})

test('a comparator that answers something else, or a bad artifact role, is a wiring error', async () => {
  const answering = (answer: unknown) =>
    run(OATH, [sales, chart('x')], [{ mediaType: 'image/png', compare: () => answer as never }])
  const artifact = (role: string) => ({ role, mediaType: 'image/png', bytes: new Uint8Array() })
  expect(((await answering(false)) as Error).message).toBe(
    'the comparator for image/png must answer nothing, or { actual, artifacts? } with a string `actual`',
  )
  expect(
    ((await answering({ actual: 'x', artifacts: [artifact('../etc')] })) as Error).message,
  ).toBe('artifact role "../etc" must be lower-case letters, digits and hyphens')
  expect(
    ((await answering({ actual: 'x', artifacts: [artifact('diff'), artifact('diff')] })) as Error)
      .message,
  ).toBe('two artifacts have the role "diff"')
  expect(await answering(null)).toBeUndefined()
})

test('one comparator per media type for the whole project', () => {
  const compare: Comparator = () => undefined
  const at = (mediaType: string, sourceLine: number) => ({
    mediaType,
    compare,
    sourceFile: 'c.steps.ts',
    sourceLine,
  })
  expect(() =>
    buildRegistry({
      parameterTypes: [],
      steps: [],
      comparators: [at('image/png', 1), at('image/png', 7)],
    }),
  ).toThrow(
    'duplicate comparator for image/png at c.steps.ts:1 and c.steps.ts:7: a media type has one comparator for the whole project',
  )
  expect(() =>
    buildRegistry({ parameterTypes: [], steps: [], comparators: [at('png', 3)] }),
  ).toThrow(
    'comparator for "png" at c.steps.ts:3: a comparator is registered for a media type (image/png) or a whole type (image/*)',
  )
})

test('an artifact is named by the cell’s line and its role', () => {
  const span = { startLine: 12, startCol: 1, endLine: 12, endCol: 2, startOffset: 0, endOffset: 1 }
  const artifact = { role: 'actual', mediaType: 'image/svg+xml', bytes: new Uint8Array() }
  expect(artifactPath('varar/a.md', span, artifact)).toBe(
    '.varar/artifacts/varar/a.md/12-actual.svg',
  )
})
