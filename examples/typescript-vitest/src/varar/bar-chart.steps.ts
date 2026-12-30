import { steps } from '@varar/varar'
import { barChart } from '../bar-chart.ts'

const { stimulus, sensor } = steps(() => ({ sales: [] as ReadonlyArray<number> }))

stimulus('Sales were {int}, {int} and {int}', (_state, a, b, c) => ({ sales: [a, b, c] }))

// The image after the sentence is this sensor's one slot: it returns the chart
// it drew, and the comparator registered for PNG decides whether it is the one
// in the oath.
sensor('The chart looks like this:', (state) => barChart(state.sales))
