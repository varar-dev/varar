// The adapter reads two files from tree-sitter-typescript: the TypeScript and
// TSX grammar wasm. Depending on the package would install all ~38 MB of it
// (C sources, native prebuilds for six platforms) into every user's project,
// so it is a devDependency and the build copies just those two into
// dist/grammars/, where node-grammar-loader.ts looks first.
import { copyFile, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const outDir = new URL('../dist/grammars/', import.meta.url)
await mkdir(outDir, { recursive: true })
for (const name of ['tree-sitter-typescript.wasm', 'tree-sitter-tsx.wasm']) {
  await copyFile(require.resolve(`tree-sitter-typescript/${name}`), new URL(name, outDir))
}
