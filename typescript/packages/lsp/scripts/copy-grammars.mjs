// Copies each tree-sitter grammar's .wasm into dist/grammars/, so the
// published package carries the few MB of wasm the server actually loads
// instead of depending on the grammar packages themselves. Those ship C
// sources and native prebuilds for six platforms — ~265 MB installed — which
// made a cold start of the MCP server under `npx` outlast an agent's 30 s connect timeout
// and leave a half-written npx cache behind. The grammar packages are
// devDependencies; this list is every one of them.
import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const outDir = new URL('../dist/grammars/', import.meta.url)
await mkdir(outDir, { recursive: true })

const grammars = Object.keys(pkg.devDependencies).filter((name) => /(^|\/)tree-sitter-/.test(name))
for (const name of grammars) {
  const root = dirname(require.resolve(`${name}/package.json`))
  const wasms = (await readdir(root)).filter((file) => file.endsWith('.wasm'))
  if (wasms.length === 0) throw new Error(`${name} has no .wasm at its root`)
  for (const wasm of wasms) await copyFile(join(root, wasm), new URL(wasm, outDir))
}
