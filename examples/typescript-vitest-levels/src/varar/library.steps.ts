import { steps } from '@varar/varar'
import { openDriver } from '../drivers/index.ts'
import { GBP, type Money } from '../library.ts'

// `group` is the group VARAR_GROUP picked, which names the level. `use` has
// Varar dispose the driver when the example ends, whatever happened.
const { stimulus, sensor } = steps(async ({ use, group }) => ({
  library: use(await openDriver(group)),
  fee: GBP(0),
  granted: false,
}))
  .param(
    'date',
    /[A-Z][a-z]+ \d{1,2}, \d{4}/,
    (raw) => new Date(raw),
    (d) => d.toLocaleDateString('en-US', { dateStyle: 'long' }),
  )
  .param(
    'money',
    /£(?=.*\d.*)[-+]?\d*(?:\.(?=\d.*))?\d*|\d+p/,
    (raw): Money =>
      raw.endsWith('p') ? GBP(Number.parseFloat(raw) / 100) : GBP(Number.parseFloat(raw.slice(1))),
    (m) => (m.value < 1 ? `${Math.round(m.value * 100)}p` : `£${m.value.toFixed(2)}`),
  )

stimulus('borrowed {emph}, due back on {date}', async (state, title, due) => {
  await state.library.lend(title, due)
})

stimulus('returns it on {date}', async (state, returnedOn) => ({
  ...state,
  fee: await state.library.returnAll(returnedOn),
}))

sensor('owes a {money} late fee', (state) => state.fee)

sensor('{money} for each day overdue', (state) => state.library.feePerDay())

stimulus('asks to borrow {emph} on {date}', async (state, _title, on) => ({
  ...state,
  granted: await state.library.mayBorrow(on),
}))

sensor('the library refuses', (state) => {
  if (state.granted) throw new Error('expected the library to refuse')
})

sensor('the library agrees', (state) => {
  if (!state.granted) throw new Error('expected the library to agree')
})
