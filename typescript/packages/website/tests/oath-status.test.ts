import type { ExampleResult, OathResults } from '@varar/core'
import { expect, test } from 'vitest'
import { oathStatus } from '../src/lib/oath-status.ts'

const results = (...statuses: ReadonlyArray<ExampleResult['status']>): OathResults => ({
  version: 3,
  oathPath: 'discounts.md',
  sourceHash: 'x',
  examples: statuses.map((status) => ({ name: 'example', status, lines: [1] })),
})

test('an oath is kept when every example passes', () => {
  expect(oathStatus(results('passed', 'passed'))).toBe('kept')
})

test('one failing example breaks the oath', () => {
  expect(oathStatus(results('passed', 'failed'))).toBe('broken')
})

test('an oath with nothing that ran is neither kept nor broken', () => {
  expect(oathStatus(results())).toBeUndefined()
  expect(oathStatus(results('skipped'))).toBeUndefined()
})
