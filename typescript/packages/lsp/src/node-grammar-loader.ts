import type { GrammarLoader } from '@varar/language'
import { createNodeGrammarLoader as createLoader } from '@varar/language/node'

// Resolved dynamically at runtime, so knip can't trace these specifiers —
// hence the `ignoreDependencies: [...]` entry for this package in knip.json.
const GRAMMAR_FILES: Readonly<Record<string, string>> = {
  typescript: 'tree-sitter-typescript/tree-sitter-typescript.wasm',
  'typescript-tsx': 'tree-sitter-typescript/tree-sitter-tsx.wasm',
  python: 'tree-sitter-python/tree-sitter-python.wasm',
  java: 'tree-sitter-java/tree-sitter-java.wasm',
  kotlin: '@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm',
  ruby: 'tree-sitter-ruby/tree-sitter-ruby.wasm',
  rust: 'tree-sitter-rust/tree-sitter-rust.wasm',
  csharp: 'tree-sitter-c-sharp/tree-sitter-c_sharp.wasm',
  go: 'tree-sitter-go/tree-sitter-go.wasm',
  dart: 'tree-sitter-dart-orchard/tree-sitter-dart_orchard.wasm',
}

export function createNodeGrammarLoader(): GrammarLoader {
  return createLoader({
    files: GRAMMAR_FILES,
    // The build copies the wasm files here (scripts/copy-grammars.mjs).
    packagedDir: new URL('grammars/', import.meta.url),
    resolve: (specifier) => import.meta.resolve(specifier),
    // The packaged VS Code extension bundles this server without its
    // node_modules; its esbuild step copies the grammar wasm files next to
    // the bundle and sets VAR_GRAMMAR_DIR when forking the server.
    overrideDir: process.env.VAR_GRAMMAR_DIR,
  })
}
