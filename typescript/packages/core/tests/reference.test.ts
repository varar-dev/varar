import { expect, test } from 'vitest'
import { parse } from '../src/parse.ts'
import { plan } from '../src/plan.ts'
import { buildWorkspace, emptyWorkspace, references, slugify } from '../src/reference.ts'
import { addStep, createRegistry, type Registry } from '../src/registry.ts'

// Reuse is a link (ADR 0016): a block whose entire content is a link to an oath
// section splices that section's steps in at its own position.

// These tests are about references; their examples need no sensor.
const NO_SENSOR_CHECK = { 'example-without-sensor': 'off' } as const

function reg(): Registry {
  let r = createRegistry()
  for (const expression of [
    'The library holds {string}',
    'Fees are enabled',
    'Maya borrows {string}',
    'She owes {string}',
    'The nightly batch runs',
  ]) {
    r = addStep(r, {
      expression,
      expressionSourceFile: 'steps.ts',
      expressionSourceLine: 1,
      kind: expression.startsWith('She owes') ? 'sensor' : 'stimulus',
      handler: () => {},
    })
  }
  return r
}

const SHARED = `# Shared

## A stocked library

The library holds "Dune".

## Fees are enabled

Fees are enabled.
`

function planWith(main: string, shared = SHARED) {
  const docs = [parse('varar/fees.md', main), parse('varar/shared.md', shared)]
  const workspace = buildWorkspace(docs)
  return {
    main: plan(docs[0]!, reg(), workspace, NO_SENSOR_CHECK),
    shared: plan(docs[1]!, reg(), workspace, NO_SENSOR_CHECK),
  }
}

test('a link-only paragraph splices the referenced section into the example', () => {
  const { main } = planWith(`# Late fees

[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma". She owes "£2.50".
`)

  expect(main.examples).toHaveLength(1)
  expect(main.examples[0]?.steps.map((s) => s.text)).toEqual([
    'The library holds "Dune"',
    'Maya borrows "Emma"',
    'She owes "£2.50"',
  ])
})

test('the example is keyed by its own first matching paragraph, not the link', () => {
  const { main } = planWith(`# Late fees

[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`)

  expect(main.examples[0]?.key).toBe('Maya borrows "Emma"')
  expect(main.examples[0]?.name).toBe('Late fees')
})

test('a spliced step carries the document its spans belong to', () => {
  const { main } = planWith(`[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`)

  const [spliced, own] = main.examples[0]?.steps ?? []
  expect(spliced?.docPath).toBe('varar/shared.md')
  expect(own?.docPath).toBeUndefined()
})

test('a referenced section stops being a standalone example', () => {
  const { shared } = planWith(`[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`)

  // "Fees are enabled" is untouched; the consumed section is gone.
  expect(shared.examples.map((e) => e.name)).toEqual(['Fees are enabled'])
})

test('a reference can appear mid-example, sharing the same state', () => {
  const { main } = planWith(`Maya borrows "Emma".

[Fees are enabled](./shared.md#fees-are-enabled)

She owes "£2.50".
`)

  expect(main.examples).toHaveLength(1)
  expect(main.examples[0]?.steps.map((s) => s.text)).toEqual([
    'Maya borrows "Emma"',
    'Fees are enabled',
    'She owes "£2.50"',
  ])
})

test('a same-file reference resolves against the document being planned', () => {
  const source = `# Setup

## Groundwork

Fees are enabled.

# Late fees

[Groundwork](#groundwork)

Maya borrows "Emma".
`
  const doc = parse('varar/one.md', source)
  const p = plan(doc, reg(), buildWorkspace([doc]))

  expect(p.examples).toHaveLength(1)
  expect(p.examples[0]?.steps.map((s) => s.text)).toEqual([
    'Fees are enabled',
    'Maya borrows "Emma"',
  ])
})

test('a blockquote or list item spells the same reference', () => {
  const quoted = planWith(`> [A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`).main
  const listed = planWith(`- [A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`).main

  expect(quoted.examples[0]?.steps).toHaveLength(2)
  expect(listed.examples[0]?.steps).toHaveLength(2)
})

test('references nest to any depth', () => {
  const shared = `# Shared

## Base

Fees are enabled.

## A stocked library

[Base](#base)

The library holds "Dune".
`
  const { main } = planWith(
    `[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`,
    shared,
  )

  expect(main.examples[0]?.steps.map((s) => s.text)).toEqual([
    'Fees are enabled',
    'The library holds "Dune"',
    'Maya borrows "Emma"',
  ])
})

test('a reference cycle is reported, not recursed into', () => {
  const shared = `# Shared

## A

[B](#b)

Fees are enabled.

## B

[A](#a)

The library holds "Dune".
`
  const { main } = planWith(
    `[A](./shared.md#a)

Maya borrows "Emma".
`,
    shared,
  )

  expect(main.diagnostics.map((d) => d.code)).toContain('reference-cycle')
})

test('a link to a document the workspace does not hold is an error, not prose', () => {
  const { main } = planWith(`[Missing](./nope.md#anything)

Maya borrows "Emma".
`)

  const diagnostic = main.diagnostics.find((d) => d.code === 'reference-not-found')
  expect(diagnostic?.message).toContain('varar/nope.md')
})

test('a link whose section contributes no steps is an error', () => {
  const { main } = planWith(`[Typo](./shared.md#a-stoked-library)

Maya borrows "Emma".
`)

  expect(main.diagnostics.map((d) => d.code)).toContain('reference-empty')
})

test('a link-only paragraph with any other target stays prose', () => {
  const source = `[the docs](https://varar.dev/reference/examples/)

Maya borrows "Emma".
`
  const doc = parse('varar/fees.md', source)
  const p = plan(doc, reg(), emptyWorkspace(), NO_SENSOR_CHECK)

  expect(references(doc)).toEqual([])
  expect(p.diagnostics).toEqual([])
  expect(p.examples).toHaveLength(1)
})

test('a link inside a sentence is content, not a reference', () => {
  const doc = parse(
    'varar/fees.md',
    'See [A stocked library](./shared.md#a-stocked-library) first.\n',
  )
  expect(references(doc)).toEqual([])
})

test('references() resolves targets against the referring document', () => {
  const doc = parse('varar/deep/fees.md', '[Up](../shared.md#a-stocked-library)\n')
  expect(references(doc)).toEqual([
    { path: 'varar/shared.md', slug: 'a-stocked-library', text: 'Up' },
  ])
})

test('slugs follow GitHub: inline markup dropped, punctuation stripped', () => {
  expect(slugify('A *stocked* library')).toBe('a-stocked-library')
  expect(slugify('Fees, VAT & rounding!')).toBe('fees-vat--rounding')
  expect(slugify('`code` spans')).toBe('code-spans')
})

test('an example a reference opens is placed at the reference block, under the referring document’s headings', () => {
  // The spliced steps keep their spans in shared.md; the EXAMPLE lives in
  // fees.md. Its span used to be built from the section's offsets read against
  // fees.md's source, which put it at an unrelated line.
  const main = `# Late fees

[A stocked library](./shared.md#a-stocked-library)

Maya borrows "Emma".
`
  const { main: planned } = planWith(main)
  const ex = planned.examples[0]!
  expect(ex.scopeStack).toEqual(['Late fees'])
  expect(ex.span.startLine).toBe(3)
  expect(ex.span.startCol).toBe(1)
  expect(ex.span.endLine).toBe(5)
  expect(main.slice(ex.span.startOffset, ex.span.endOffset)).toBe(
    '[A stocked library](./shared.md#a-stocked-library)\n\nMaya borrows "Emma".',
  )
})

test('an example that is nothing but a reference spans the reference block and keeps the host headings', () => {
  const main = `# Late fees

## Invariants

[Fees are enabled](./shared.md#fees-are-enabled)
`
  const { main: planned } = planWith(main)
  expect(planned.examples).toHaveLength(1)
  const ex = planned.examples[0]!
  expect(ex.steps.map((s) => s.text)).toEqual(['Fees are enabled'])
  expect(ex.scopeStack).toEqual(['Late fees', 'Invariants'])
  expect(main.slice(ex.span.startOffset, ex.span.endOffset)).toBe(
    '[Fees are enabled](./shared.md#fees-are-enabled)',
  )
})

test('a reference mid-example extends the example to the reference block, not into the other file', () => {
  const main = `# Late fees

Maya borrows "Emma".

[Fees are enabled](./shared.md#fees-are-enabled)
`
  const { main: planned } = planWith(main)
  const ex = planned.examples[0]!
  expect(ex.steps.map((s) => s.text)).toEqual(['Maya borrows "Emma"', 'Fees are enabled'])
  expect(main.slice(ex.span.startOffset, ex.span.endOffset)).toBe(
    'Maya borrows "Emma".\n\n[Fees are enabled](./shared.md#fees-are-enabled)',
  )
})

test('a link that climbs above the workspace root keeps its leading ../', () => {
  // toOathPath keeps `../` for an oath outside the root; the resolver must too,
  // or `../../shared/b.md` from `varar/a.md` would land on `shared/b.md`.
  const doc = parse('varar/a.md', '[Up](../../shared/b.md#setup)\n')
  expect(references(doc)[0]?.path).toBe('../shared/b.md')
  const deeper = parse('../outside/a.md', '[Up](../b.md)\n')
  expect(references(deeper)[0]?.path).toBe('../b.md')
})

// ADR 0016's "ambiguous anchor": the anchor a reference names belongs to two
// headings in the target file (`## Setup` twice). Sections resolve through the
// scope stack, which cannot tell them apart, so the reference is an error.
const TWICE = `# Shared

## Setup

The library holds "Dune".

## Other

Fees are enabled.

## Setup

The library holds "Emma".
`

test('a reference whose anchor names two headings is ambiguous-anchor, and contributes nothing', () => {
  const { main } = planWith(
    `# Fees

[Setup](./shared.md#setup)

Maya borrows "Emma".
`,
    TWICE,
  )
  expect(main.diagnostics.map((d) => d.code)).toEqual(['ambiguous-anchor'])
  const d = main.diagnostics[0]!
  expect(d.severity).toBe('error')
  expect(d.message).toContain('"varar/shared.md" has 2 headings with the anchor "#setup"')
  expect(d.message).toContain('lines 3, 11')
  // Anchored on the reference block, like every other reference diagnostic.
  expect(d.span.startLine).toBe(3)
  // Neither section is spliced in; the example is its own paragraph alone.
  expect(main.examples.map((ex) => ex.steps.map((s) => s.text))).toEqual([['Maya borrows "Emma"']])
})

test('an anchor that names exactly one heading is not ambiguous', () => {
  const { main } = planWith('# Fees\n\n[Other](./shared.md#other)\n', TWICE)
  expect(main.diagnostics).toEqual([])
  expect(main.examples[0]?.steps.map((s) => s.text)).toEqual(['Fees are enabled'])
})

test('a whole-file reference names no heading and is never ambiguous', () => {
  const { main } = planWith('# Fees\n\n[Shared](./shared.md)\n', TWICE)
  expect(main.diagnostics).toEqual([])
})

test('a same-file ambiguous anchor is checked against the document itself, workspace or not', () => {
  const doc = parse(
    'varar/solo.md',
    `# Solo

## Setup

The library holds "Dune".

## Setup

The library holds "Emma".

## Late fees

[Setup](#setup)

Maya borrows "Emma".
`,
  )
  const result = plan(doc, reg(), emptyWorkspace())
  expect(result.diagnostics.map((d) => d.code)).toEqual(['ambiguous-anchor'])
  expect(result.diagnostics[0]?.span.startLine).toBe(13)
})

test('headings that differ only in inline markup or case still share an anchor', () => {
  // GitHub slugs `## *Setup*` and `## setup` both to #setup.
  const { main } = planWith(
    '# Fees\n\n[Setup](./shared.md#setup)\n',
    '# Shared\n\n## *Setup*\n\nFees are enabled.\n\n## setup\n\nFees are enabled.\n',
  )
  expect(main.diagnostics.map((d) => d.code)).toEqual(['ambiguous-anchor'])
})

test('a sensor that a reference splices in counts for the example it joins', () => {
  const docs = [
    parse('varar/fees.md', '# Fees\n\nMaya borrows "Emma".\n\n[Owing](./owing.md)\n'),
    parse('varar/owing.md', '# Owing\n\nShe owes "£2.50".\n'),
  ]
  const p = plan(docs[0]!, reg(), buildWorkspace(docs))
  expect(p.examples[0]?.steps.map((s) => s.stepDef.kind)).toEqual(['stimulus', 'sensor'])
  expect(p.diagnostics).toEqual([])
})
