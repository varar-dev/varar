// Draws the knitted bands: `node scripts/knit-bands.mjs` writes the two SVGs in
// src/assets. Each is one repeat of the pattern in a single colour, used as a
// CSS mask, so the page decides the colour.
//
// The charts read like knitting charts: # is a stitch in the pattern colour. The
// motifs are old, shared Norwegian ones: the eight-petalled rose, lice and a
// zigzag. This is not the Marius pattern, which is protected.
import { writeFileSync } from 'node:fs'

/** Between sections of the front page. It grows out of the section below it. */
const rose = `
#...#...#...#...#...#...
........................
....#.....#.............
....##...##........#....
....###.###.............
....###.###........#....
####.##.##.####...#.#...
.####.#.#.####...#...#..
..####...####...#..#..#.
.......#.......#..###..#
..####...####...#..#..#.
.####.#.#.####...#...#..
####.##.##.####...#.#...
....###.###........#....
....###.###.............
....##...##........#....
....#.....#.............
........................
#.......#.......#.......
##.....###.....###.....#
###...#####...#####...##
####.#######.#######.###
`

/** Hangs under the header of the docs. */
const edge = `
####.#######.#######.###
###...#####...#####...##
##.....###.....###.....#
#.......#.......#.......
........................
#...#...#...#...#...#...
`

const STITCH = { width: 5, height: 4.4, slant: 1.6, gap: 0.2 }

/** One stitch: two slanted halves that meet in a V. */
function stitch(column, row) {
  const { width, height, slant, gap } = STITCH
  const half = width / 2 - gap
  const leg = height - gap
  const x = column * width + gap / 2
  const y = row * height
  const n = (value) => Number(value.toFixed(2))
  return (
    `M${n(x)} ${n(y)}l${n(half)} ${slant}v${n(leg)}l${n(-half)} ${-slant}z` +
    `M${n(x + width - gap)} ${n(y)}v${n(leg)}l${n(-half)} ${slant}v${n(-leg)}z`
  )
}

function knit(name, title, chart) {
  const rows = chart.trim().split('\n')
  const width = rows[0].length * STITCH.width
  const height = Number((rows.length * STITCH.height + STITCH.slant).toFixed(2))
  const path = rows
    .flatMap((row, y) => [...row].map((cell, x) => (cell === '#' ? stitch(x, y) : '')))
    .join('')
  writeFileSync(
    new URL(`../src/assets/${name}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><title>${title}</title><path d="${path}"/></svg>\n`,
  )
}

knit('knit-rose', 'Knitted band of eight-petalled roses', rose)
knit('knit-edge', 'Knitted zigzag edge', edge)
