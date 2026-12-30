const BAR = 16
const GAP = 8
const UNIT = 8

// A bar per value, as an SVG document.
export function barChart(values: ReadonlyArray<number>): string {
  const width = GAP + values.length * (BAR + GAP)
  const height = GAP + Math.max(0, ...values) * UNIT + GAP
  const bars = values.map((value, i) => {
    const x = GAP + i * (BAR + GAP)
    const y = height - GAP - value * UNIT
    return `  <rect x="${x}" y="${y}" width="${BAR}" height="${value * UNIT}" fill="#2662a8"/>\n`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">\n${bars.join('')}</svg>\n`
}
