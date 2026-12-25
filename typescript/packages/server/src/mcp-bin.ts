#!/usr/bin/env node
import { resolve } from 'node:path'
import { rootFromArgv, runMcp } from './mcp.ts'

// An agent host may not start the server in the project directory. Claude
// Code says where the project is in CLAUDE_PROJECT_DIR; other hosts can pass
// --root.
const root = rootFromArgv(process.argv.slice(2))

runMcp(resolve(root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd())).catch((err: unknown) => {
  process.stderr.write(`varar-mcp: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exitCode = 1
})
