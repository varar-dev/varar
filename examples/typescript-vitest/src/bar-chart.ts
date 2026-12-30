import { PNG } from 'pngjs'

const BAR = 16
const GAP = 8
const UNIT = 8
const BLUE = [38, 98, 168] as const

// A bar per value, as the bytes of a PNG.
export function barChart(values: ReadonlyArray<number>): Uint8Array {
  const width = GAP + values.length * (BAR + GAP)
  const height = GAP + Math.max(0, ...values) * UNIT + GAP
  const png = new PNG({ width, height })
  png.data.fill(255)
  values.forEach((value, i) => {
    const left = GAP + i * (BAR + GAP)
    const top = height - GAP - value * UNIT
    for (let y = top; y < height - GAP; y++) {
      for (let x = left; x < left + BAR; x++) {
        png.data.set(BLUE, (y * width + x) * 4)
      }
    }
  })
  return PNG.sync.write(png)
}
