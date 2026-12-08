import type { GrammarLoader } from '@varar/language'
import { createNodeGrammarLoader as createLoader } from '@varar/language/node'

// The vitest adapter only ever scans `.steps.ts` / `.steps.tsx` files, so it
// needs just the TypeScript grammars — not the full per-language set the LSP
// carries. Resolved dynamically at runtime, so knip can't trace these
// specifiers — hence the `ignoreDependencies: [...]` entry for this package
// in knip.json.
const GRAMMAR_FILES: Readonly<Record<string, string>> = {
  typescript: 'tree-sitter-typescript/tree-sitter-typescript.wasm',
  'typescript-tsx': 'tree-sitter-typescript/tree-sitter-tsx.wasm',
}

export function createNodeGrammarLoader(): GrammarLoader {
  return createLoader({
    files: GRAMMAR_FILES,
    // The build copies the two wasm files here (scripts/copy-grammars.mjs).
    packagedDir: new URL('grammars/', import.meta.url),
    resolve: (specifier) => import.meta.resolve(specifier),
  })
}
