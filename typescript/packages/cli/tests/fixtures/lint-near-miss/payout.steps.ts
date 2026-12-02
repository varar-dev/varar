import { steps } from '@varar/varar'

const { stimulus, sensor } = steps()

stimulus('the coowner {string} has bought {int} shares', () => {})

sensor('Owen is paid {int}', () => {})
