import { steps } from '@varar/varar'

const { stimulus, sensor } = steps<{ readonly total: number }>(() => ({ total: 0 }))

stimulus('I add {int}', (state, n) => {
  if (n >= 1000) throw new Error(`${n} is too much`)
  return { total: state.total + n }
})

sensor('The total is {int}', (state) => state.total)

sensor('I add amount and expect total', (state, row: { amount: string; total: string }) => {
  const total = state.total + Number(row.amount)
  return { amount: row.amount, total: String(total) }
})
