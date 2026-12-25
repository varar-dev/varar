import { readFileSync } from 'node:fs'

// The version of this package, read from its own package.json, which sits
// beside both src/ and dist/. Nothing to stamp at release time: the manifest
// is the one place the version is written.
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string
}

export const VERSION: string = manifest.version
