import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { type ResolvedSelector, type SelectableExample, selectExamples } from '../src/select.ts'

// conformance/selection: the pure selectors of ADR 0020, shared by every port.
const CASES_DIR = fileURLToPath(new URL('../../../../conformance/selection/cases', import.meta.url))

type Case = {
  readonly examples: ReadonlyArray<SelectableExample>
  readonly selector: ResolvedSelector
  readonly selected: ReadonlyArray<string> | null
  readonly error: string | null
}

for (const file of readdirSync(CASES_DIR).sort()) {
  const c = JSON.parse(readFileSync(join(CASES_DIR, file), 'utf8')) as Case
  test(`selection conformance: ${file}`, () => {
    if (c.error === null) {
      const picked = selectExamples(c.selector, c.examples).map((e) => `${e.oathPath}\t${e.key}`)
      expect(picked).toEqual(c.selected)
    } else {
      expect(() => selectExamples(c.selector, c.examples)).toThrowError(
        expect.objectContaining({ message: c.error }),
      )
    }
  })
}
