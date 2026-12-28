import { steps } from '@varar/varar'
import { Store } from '../store.ts'

const { stimulus, sensor } = steps(() => ({ store: new Store(), code: '', outcome: '' }))

stimulus('orders with {word}', (state, code) => ({
  ...state,
  code,
  outcome: state.store.order(code),
}))

stimulus('cancels the order', (state) => {
  state.store.cancel(state.code)
  return state
})

sensor('the code is {word}.', (state) => state.outcome)
