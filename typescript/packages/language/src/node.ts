// Node-only entry point (`@varar/language/node`). Kept out of the main entry,
// which the website bundles for the browser.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GrammarLoader } from './grammar-loader.ts'

export type NodeGrammarLoaderOptions = {
  // Language id → `<grammar package>/<file>.wasm`. Wasm basenames are unique
  // across the grammar packages, so every lookup below is by basename alone.
  readonly files: Readonly<Record<string, string>>
  // Where a published package keeps its copies of the wasm files (its build
  // copies them there). The grammar packages themselves are
  // devDependencies: they ship C sources and native prebuilds for six
  // platforms, tens of MB each, of which only the wasm is read.
  readonly packagedDir: URL
  // The caller's `import.meta.resolve`, for running from source in the
  // workspace, where the grammar packages are installed as devDependencies of
  // the caller (not of this package).
  readonly resolve: (specifier: string) => string
  // A flat directory of wasm files that wins over everything else (the VS
  // Code extension bundles the server without node_modules).
  readonly overrideDir?: string | undefined
}

export function createNodeGrammarLoader(options: NodeGrammarLoaderOptions): GrammarLoader {
  const { files, packagedDir, resolve, overrideDir } = options
  return {
    async load(languageId) {
      const specifier = files[languageId]
      if (!specifier) throw new Error(`No grammar wasm known for language "${languageId}"`)
      const file = basename(specifier)
      if (overrideDir) return readFile(join(overrideDir, file))
      const packaged = new URL(file, packagedDir)
      if (existsSync(packaged)) return readFile(packaged)
      return readFile(fileURLToPath(resolve(specifier)))
    },
  }
}
