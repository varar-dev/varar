import { steps } from '@varar/varar'

// Nothing in this oath matches these steps: it is all prose.
const { stimulus, sensor } = steps<{ readonly total: number }>(() => ({ total: 0 }))

stimulus('I add {int}', (state, n) => ({ total: state.total + n }))

sensor('The total is {int}', (state) => state.total)

sensor('I add amount and expect total', (state, row: { amount: string; total: string }) => {
  const total = state.total + Number(row.amount)
  return { amount: row.amount, total: String(total) }
})
