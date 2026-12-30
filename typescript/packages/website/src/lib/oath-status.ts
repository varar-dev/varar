import type { OathResults } from '@varar/core'

// What a run says about the oath as a whole. Kept needs at least one example
// that passed and none that failed; an oath with nothing to run is neither.
// An oath with an error in how it is written (`errors`, a count) is broken
// whatever its examples did: a test framework fails on it.
export type OathStatus = 'kept' | 'broken'

export function oathStatus(results: OathResults, errors = 0): OathStatus | undefined {
  if (errors > 0) return 'broken'
  if (results.examples.some((e) => e.status === 'failed')) return 'broken'
  if (results.examples.some((e) => e.status === 'passed')) return 'kept'
  return undefined
}
