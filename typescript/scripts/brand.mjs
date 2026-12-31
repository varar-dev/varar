#!/usr/bin/env node
// Builds every copy of the Varar logo from the one source in brand/.
//
//   node typescript/scripts/brand.mjs          write every asset   (pnpm brand)
//   node typescript/scripts/brand.mjs check    fail when one lags  (make brand)
//
// The assets are committed, because each consumer needs a file in its own
// tree: the Claude Code plugin installs from the release tag, `dotnet pack`
// and `vsce package` run with no Node build beside them, and Astro serves
// public/ as it is. So the rule is the one agents/plugin-version.mjs keeps for
// versions: never edit a copy, and `check` fails the gate when a copy no
// longer comes from the source.
//
// `check` loads no dependency, so CI runs it without an install. An SVG copy is
// rebuilt and compared. A PNG copy is not re-rendered, since a rasteriser's
// bytes are not a contract across platforms and versions: each PNG carries the
// hash of the source and the recipe that made it, and `check` compares that.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SOURCE = 'brand/serpent-braid.svg'

// The page colour of the website's light theme (--sl-color-bg in
// packages/website/src/styles/custom.css). The mark is drawn in near-black, so
// a registry that shows icons on a dark page needs it to bring its own ground.
const PAPER = '#fbf8f0'

// Every place the logo is published. A registry that is not here shows no
// per-package icon: npm, PyPI, RubyGems, crates.io, Maven Central, pub.dev and
// pkg.go.dev. Open VSX takes the icon from the same .vsix as the Marketplace.
const TARGETS = [
  // Browsers pick the colour: the mark alone, black or white with the scheme.
  { file: 'typescript/packages/website/public/favicon.svg', kind: 'favicon' },
  // package.json "icon": the Marketplace and Open VSX ask for 128px or more.
  { file: 'typescript/packages/vscode/icon.png', kind: 'tile', size: 256 },
  // <PackageIcon>: nuget.org recommends 128x128.
  { file: 'dotnet/icon.png', kind: 'tile', size: 128 },
  // The Claude Code plugin's icon.
  { file: 'agents/claude/varar/.claude-plugin/icon.png', kind: 'tile', size: 512 },
  // The varar-dev organization's picture, uploaded by hand in its GitHub
  // settings: GitHub recommends about 500x500, and rounds the corners itself.
  { file: 'brand/github-avatar.png', kind: 'avatar', size: 500 },
]

const read = (file) => readFileSync(join(ROOT, file))

/** The source reduced to what a copy needs: its one path and where it sits. */
function mark() {
  const svg = read(SOURCE).toString('utf8')
  const paths = [...svg.matchAll(/<path\b[^>]*>/g)]
  const viewBox = /<svg\b[^>]*\bviewBox="([^"]*)"/.exec(svg)?.[1]
  const d = / d="([^"]*)"/.exec(paths[0]?.[0] ?? '')?.[1]
  const fill = / fill="([^"]*)"/.exec(paths[0]?.[0] ?? '')?.[1]
  if (paths.length !== 1 || !viewBox || !d || !fill) {
    throw new Error(`${SOURCE}: expected one <path> with a fill, inside an <svg> with a viewBox`)
  }
  const [x, y, width, height] = viewBox.split(/[\s,]+/).map(Number)
  return { d, fill, x, y, width, height }
}

/** A square viewBox around the mark, `margin` (a fraction of the side) clear on every edge. */
function square({ x, y, width, height }, margin) {
  const side = Math.max(width, height) / (1 - 2 * margin)
  const round = (n) => Math.round(n * 100) / 100
  return {
    x: round(x - (side - width) / 2),
    y: round(y - (side - height) / 2),
    side: round(side),
  }
}

function favicon(m) {
  const box = square(m, 0)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.side} ${box.side}">` +
    `<path fill-rule="evenodd" d="${m.d}"/>` +
    '<style>path{fill:#000}@media (prefers-color-scheme:dark){path{fill:#fff}}</style>' +
    '</svg>\n'
  )
}

// How much of a PNG's side stays clear of the mark on every edge.
const MARGIN = 0.13

/**
 * The mark on a square of paper: an icon that reads on any page. A `tile`
 * rounds its own corners; an `avatar` fills the square, for a host that crops
 * the picture to its own shape.
 */
function tile(m, kind) {
  const box = square(m, MARGIN)
  const rx = kind === 'avatar' ? '' : ` rx="${box.side * 0.19}"`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.side} ${box.side}">` +
    `<rect x="${box.x}" y="${box.y}" width="${box.side}" height="${box.side}"${rx} fill="${PAPER}"/>` +
    `<path fill="${m.fill}" fill-rule="evenodd" d="${m.d}"/>` +
    '</svg>'
  )
}

// --- the stamp a PNG carries -------------------------------------------------

const STAMP_KEY = 'varar-brand'
const IEND = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82])

/** What a PNG was made from: the SVG it was rendered from, and at what size. */
const stampOf = (svg, size) => createHash('sha256').update(`${size}\n${svg}`).digest('hex')

/** `png` with a tEXt chunk `varar-brand=<stamp>` before its IEND chunk. */
function stamped(png, stamp) {
  if (!png.subarray(-IEND.length).equals(IEND)) throw new Error('not a PNG ending in IEND')
  const body = Buffer.from(`tEXt${STAMP_KEY}\0${stamp}`, 'latin1')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(body.length - 4)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([png.subarray(0, -IEND.length), length, body, crc, IEND])
}

function readStamp(png) {
  const at = png.indexOf(Buffer.from(`tEXt${STAMP_KEY}\0`, 'latin1'))
  if (at < 4) return undefined
  const end = at + 4 + png.readUInt32BE(at - 4)
  return png.subarray(at + 4 + STAMP_KEY.length + 1, end).toString('latin1')
}

// -----------------------------------------------------------------------------

async function build() {
  const { default: sharp } = await import('sharp')
  const m = mark()
  for (const target of TARGETS) {
    const out = join(ROOT, target.file)
    if (target.kind === 'favicon') {
      writeFileSync(out, favicon(m))
    } else {
      const svg = tile(m, target.kind)
      // Rendered at the target size from the vector, never scaled from pixels.
      const density = (72 * target.size) / square(m, MARGIN).side
      const png = await sharp(Buffer.from(svg), { density })
        .resize(target.size, target.size)
        .png({ compressionLevel: 9, palette: false })
        .toBuffer()
      writeFileSync(out, stamped(png, stampOf(svg, target.size)))
    }
    // biome-ignore lint/suspicious/noConsole: build script
    console.log(`wrote ${target.file}`)
  }
}

function check() {
  const m = mark()
  const stale = TARGETS.filter((target) => {
    if (!existsSync(join(ROOT, target.file))) return true
    const found = read(target.file)
    return target.kind === 'favicon'
      ? found.toString('utf8') !== favicon(m)
      : readStamp(found) !== stampOf(tile(m, target.kind), target.size)
  })
  if (stale.length === 0) return
  for (const target of stale) {
    // biome-ignore lint/suspicious/noConsole: build script
    console.error(`${target.file}: not built from ${SOURCE}`)
  }
  // biome-ignore lint/suspicious/noConsole: build script
  console.error('Run `pnpm brand` in typescript/ and commit the result.')
  process.exit(1)
}

const [command] = process.argv.slice(2)
if (command === undefined) await build()
else if (command === 'check') check()
else {
  // biome-ignore lint/suspicious/noConsole: build script
  console.error('usage: brand.mjs [check]')
  process.exit(2)
}
