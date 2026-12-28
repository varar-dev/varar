import { steps } from '@varar/varar'
import { type Order, Pharmacy } from '../pharmacy.ts'

const noOrder: Order = { item: '', quantity: 0 }
const { stimulus, sensor } = steps(() => ({ pharmacy: new Pharmacy(), item: '', order: noOrder }))

stimulus('pharmacy has {int} boxes of {word} in stock', (state, count, item) => {
  state.pharmacy.addStock(item, count)
  return { ...state, item }
})

stimulus('orders {int} box', (state, quantity) => ({
  ...state,
  order: state.pharmacy.placeOrder({ item: state.item, quantity }),
}))

stimulus('returns it unopened', (state) => {
  state.pharmacy.returnOrder(state.order)
  return state
})

sensor('gets her money back', (state) => {
  if (!state.pharmacy.isRefunded(state.order)) throw new Error('expected a refund')
})

sensor('pharmacy has {int} boxes left', (state) => state.pharmacy.stockOf(state.item))
