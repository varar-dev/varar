#!/usr/bin/env node
// Release gate: every sourcemap a published package ships must resolve inside
// that package's tarball.
//
// v0.10.1 shipped dist/*.js.map and *.d.ts.map pointing at ../src/*.ts while
// "files" left src/ out, and the maps carry no sourcesContent. Vite warned once
// per file in every downstream project ("Sourcemap … points to missing source
// files"), debuggers could not step into Varar, and go-to-definition stopped at
// the .d.ts. Nothing in the gate packed a package, so nothing noticed.
//
// For each non-private workspace package this asks `pnpm pack --dry-run` —
// the same packer release/targets/10-npm.sh publishes with — for the file
// list, then checks every listed .map: each entry of "sources" must be in the
// list too, unless the map embeds it in sourcesContent. Run after `pnpm build`
// (without dist/ there are no maps to check).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const packagesDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages')
const problems = []
let maps = 0

for (const dir of readdirSync(packagesDir)) {
  const pkgDir = join(packagesDir, dir)
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
  } catch {
    continue
  }
  if (pkg.private) continue

  const packed = JSON.parse(
    execFileSync('pnpm', ['pack', '--dry-run', '--json'], { cwd: pkgDir, encoding: 'utf8' }),
  )
  const files = new Set(packed.files.map((f) => f.path))

  for (const file of files) {
    if (!file.endsWith('.map')) continue
    maps++
    const map = JSON.parse(readFileSync(join(pkgDir, file), 'utf8'))
    const root = map.sourceRoot ?? ''
    map.sources.forEach((source, i) => {
      if (typeof map.sourcesContent?.[i] === 'string') return
      const resolved = posix.normalize(posix.join(posix.dirname(file), root, source))
      if (!files.has(resolved)) {
        problems.push(`${pkg.name}: ${file} points to ${resolved}, which the tarball lacks`)
      }
    })
  }
}

if (problems.length > 0) {
  process.stderr.write(`${problems.join('\n')}\n`)
  process.stderr.write(
    `\n${problems.length} sourcemap source(s) missing from published tarballs.` +
      ' Ship the sources ("files" in package.json) or stop emitting the maps.\n',
  )
  process.exit(1)
}
process.stdout.write(`check-pack-sourcemaps: ${maps} maps, every source is in its tarball\n`)
