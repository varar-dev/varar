import { param, steps } from '@varar/varar'

// Declares {airport} once, for every step file: IATA code, lowercased by the
// parse function. flights.steps.ts asserts the lowercasing (the .md says
// "osl"), so the parse function declared HERE must run for a step THERE.
export const airport = param('airport', /[A-Z]{3}/, (code) => code.toLowerCase())

const { stimulus, sensor } = steps<{ checkedInAt?: string }>(() => ({})).param(airport)

stimulus('I check in at {airport}', (_state, checkedInAt) => ({ checkedInAt }))

// Runs after flights.steps.ts has written its own state. Each step file has
// its own state, so this one still holds the check-in; a harness that shared
// one state between step files would have lost it, and this sensor fails.
sensor('I checked in at {airport}', (state) => state.checkedInAt)
