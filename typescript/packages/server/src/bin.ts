#!/usr/bin/env node
import { loadConfig } from '@varar/config'
import { createConnection, ProposedFeatures } from 'vscode-languageserver/node'
import { runInit } from './init/run.ts'
import { createNodeFileSystem } from './node-file-system.ts'
import { createNodeGrammarLoader } from './node-grammar-loader.ts'
import { registerHandlers } from './server.ts'
import { VERSION } from './version.ts'

const connection = createConnection(ProposedFeatures.all)
const rootOf = (rootUri: string | undefined): string =>
  (rootUri ?? process.cwd()).replace(/^file:\/\//, '')

registerHandlers(
  connection,
  async (rootUri) => {
    const root = rootOf(rootUri)
    return {
      fs: createNodeFileSystem(root),
      config: await loadConfig(root),
      grammarLoader: createNodeGrammarLoader(),
      root,
    }
  },
  { init: (rootUri, request) => runInit(rootOf(rootUri), VERSION, request) },
)
connection.listen()
