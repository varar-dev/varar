import { steps } from '@varar/varar'

// The second stimulus returns nothing. The state it was handed must carry on
// to the sensor untouched, so `a` reads back 1. An executor that stored the
// "nothing" as the next state would read back 0 — which is what this bundle
// pins against (#171).
const { stimulus, sensor } = steps<{ a: number }>(() => ({ a: 0 }))

stimulus('I set a to 1', () => ({ a: 1 }))

stimulus('I change nothing', () => undefined)

sensor('Then a is {int}', (state) => state?.a ?? 0)
