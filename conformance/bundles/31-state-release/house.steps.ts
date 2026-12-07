import { type RunContext, steps } from '@varar/varar'

// Every acquire and release, in order, for the last example to read. Module
// scope on purpose: it must outlive the examples it records.
const log: string[] = []
let houses = 0
let collapseNext = false

// A door or a window. It is released through JavaScript's own disposal
// protocol, and its release sees what failed the example through the run
// context. A jammed one is still logged as released, then throws.
class Opening {
  jammed = false
  constructor(
    readonly house: number,
    readonly name: string,
    readonly run: RunContext,
  ) {
    log.push(`house ${house}: acquire ${name}`)
  }

  [Symbol.dispose](): void {
    const seen = this.run.failure
    log.push(
      `house ${this.house}: release ${this.name}` +
        (seen === undefined ? '' : `, seeing: ${(seen as Error).message}`),
    )
    if (this.jammed) throw new Error(`the ${this.name} jammed`)
  }
}

type House = {
  readonly door: Opening
  readonly window: Opening
  readonly painted: boolean
}

const { stimulus, sensor } = steps<House>((run) => {
  const number = ++houses
  const door = run.use(new Opening(number, 'door', run))
  if (collapseNext) {
    collapseNext = false
    throw new Error(`house ${number} fell down`)
  }
  const window = run.use(new Opening(number, 'window', run))
  return { door, window, painted: false }
})

stimulus('I build a house', () => {})

stimulus('I build a house with a jammed door', (house) => {
  house.door.jammed = true
})

stimulus('I build a house with a jammed door and a jammed window', (house) => {
  house.door.jammed = true
  house.window.jammed = true
})

// Replaces the state with a new value holding the same openings.
stimulus('I paint the house', (house) => ({ ...house, painted: true }))

stimulus('The next house falls down while it is built', () => {
  collapseNext = true
})

stimulus('The roof falls in', () => {
  throw new Error('the roof fell in')
})

sensor('The house has {int} openings', (house) => [house.door, house.window].length)

sensor('The log reads:', () => `${log.join('\n')}\n`)
