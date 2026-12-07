import { param } from '../../src/index.ts'

// Stands in for a step file that declares a shared parameter type. A function
// rather than a top-level `export const`, because the suite resets the builder
// before every test and a module body runs only once.
export const declareAirport = () => param('airport', /[A-Z]{3}/, (code) => ({ code }))
