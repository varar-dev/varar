import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { buildRegistry, type StepKind } from '../src/index.ts'

// The registry corpus (conformance/registry/README.md): declarations in, and
// either a registry or one exact error message out. Every port runs the same
// cases, so the words a project sees for a bad declaration cannot drift.
const CASES_DIR = fileURLToPath(new URL('../../../../conformance/registry/cases', import.meta.url))

type Case = {
  readonly parameterTypes: ReadonlyArray<{
    readonly name: string
    readonly regexp: string
    readonly sourceFile: string
    readonly sourceLine: number
  }>
  readonly steps: ReadonlyArray<{
    readonly kind: StepKind
    readonly expression: string
    readonly sourceFile: string
    readonly sourceLine: number
  }>
  // The media types comparators are registered for (ADR 0023). Absent in the
  // cases that are not about comparators.
  readonly comparators?: ReadonlyArray<{
    readonly mediaType: string
    readonly sourceFile: string
    readonly sourceLine: number
  }>
  readonly error: string | null
}

const build = (c: Case) =>
  buildRegistry({
    parameterTypes: c.parameterTypes,
    steps: c.steps.map((s) => ({
      kind: s.kind,
      expression: s.expression,
      expressionSourceFile: s.sourceFile,
      expressionSourceLine: s.sourceLine,
      handler: () => undefined,
    })),
    comparators: (c.comparators ?? []).map((comparator) => ({
      ...comparator,
      compare: () => undefined,
    })),
  })

const message = (run: () => unknown): string | null => {
  try {
    run()
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('registry conformance', () => {
  const files = readdirSync(CASES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()

  test('the corpus is not empty', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  for (const file of files) {
    test(file.replace(/\.json$/, ''), () => {
      const c = JSON.parse(readFileSync(join(CASES_DIR, file), 'utf8')) as Case
      expect(message(() => build(c))).toBe(c.error)
    })
  }
})
