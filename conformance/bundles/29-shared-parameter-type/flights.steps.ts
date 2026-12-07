import { steps } from '@varar/varar'

// Uses {airport}, which places.steps.ts declares. Parameter types live in one
// registry for the whole project, so the name resolves here — and this file
// loads FIRST (bundles load their step files in name order), so the bundle
// also pins that a type may be declared after the steps that use it.
//
// It deliberately does not import the definition: an import would run
// places.steps.ts first and the order would no longer be exercised. The typed
// form, `steps(factory).param(airport)`, is covered by the package's own tests.
const { stimulus, sensor } = steps<{ dest?: string }>(() => ({}))

stimulus('I fly to {airport}', (_state, dest: string) => ({ dest }))

// The trailing "." is matched literally, so {word} captures just the code.
sensor('The destination code is {word}.', (state) => state.dest)
