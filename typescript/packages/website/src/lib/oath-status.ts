import type { OathResults } from '@varar/core'

// What a run says about the oath as a whole. Kept needs at least one example
// that passed and none that failed; an oath with nothing to run is neither.
export type OathStatus = 'kept' | 'broken'

export function oathStatus(results: OathResults): OathStatus | undefined {
  if (results.examples.some((e) => e.status === 'failed')) return 'broken'
  if (results.examples.some((e) => e.status === 'passed')) return 'kept'
  return undefined
}
