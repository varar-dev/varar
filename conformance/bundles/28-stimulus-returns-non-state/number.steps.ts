import { steps } from '@varar/varar'

// A stimulus returns the complete next state (an object), or nothing. A number
// is neither, and must fail the step with ReturnShapeError rather than become
// the state the next step reads (#172).
const { stimulus } = steps<{ a: number }>(() => ({ a: 0 }))

stimulus('I return the number 42 as the state', () => 42 as never)
