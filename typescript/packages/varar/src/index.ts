// Public entry point for step authors. Intentionally minimal — `steps`,
// `param` and `comparator` (and their types). The stateful implementation and
// the adapter glue live in ./internal.js; the glue is exposed separately via @varar/varar/registry.
export { comparator, type Param, param, type Steps, steps } from './internal.ts'
export type { Releasable, RunContext } from './run-context.ts'
