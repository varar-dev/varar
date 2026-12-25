import { steps } from '@varar/varar'

// A soft line break reads as a space: these steps match across wrapped lines,
// and a {string} that wraps captures its words joined by one space.
const { stimulus, sensor } = steps<{ readonly coach: string }>(() => ({ coach: '' }))

stimulus('agent joins with the agent link as {string}', (_state, coach) => ({ coach }))

sensor('the coach is {string}', (state) => state.coach)
