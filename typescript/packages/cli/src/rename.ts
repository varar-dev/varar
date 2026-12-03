import { relative } from 'node:path'
import { type FileEdit, openWorkspace } from '@varar/lsp/workspace'

export type RenameOptions = {
  readonly cwd: string
  readonly from: string | undefined
  readonly to: string | undefined
  readonly dryRun: boolean
  readonly json: boolean
  readonly writeStdout: (s: string) => void
  readonly writeStderr: (s: string) => void
}

export type RenameResult = { readonly exitCode: number }

/**
 * Rename a step expression and rewrite every sentence it matches — the same
 * engine as F2 in an editor, for a shell or a coding agent. Hand-editing an
 * expression is how a sentence silently turns into prose; this either rewrites
 * every site so it still matches, or refuses and changes nothing.
 */
export async function runRename(opts: RenameOptions): Promise<RenameResult> {
  if (opts.from === undefined || opts.to === undefined) {
    opts.writeStderr('Usage: varar rename <old expression> <new expression> [--dry-run] [--json]\n')
    return { exitCode: 2 }
  }
  const workspace = await openWorkspace(opts.cwd)
  const plan = await workspace.rename(opts.from, opts.to)
  if (!plan.ok) {
    if (opts.json)
      opts.writeStdout(`${JSON.stringify({ ok: false, error: plan.error }, null, 2)}\n`)
    else opts.writeStderr(`varar: ${plan.error}\n`)
    return { exitCode: 1 }
  }
  const written = opts.dryRun ? [] : await workspace.apply(plan.edits)
  if (opts.json) {
    const edits = plan.edits.map((e) => ({
      ...location(opts.cwd, e),
      oldText: e.oldText,
      newText: e.newText,
    }))
    const files = written.map((p) => relative(opts.cwd, p))
    opts.writeStdout(
      `${JSON.stringify({ ok: true, dryRun: opts.dryRun, edits, written: files }, null, 2)}\n`,
    )
  } else {
    for (const e of plan.edits) {
      const { path, line, col } = location(opts.cwd, e)
      opts.writeStdout(`${path}:${line}:${col}  ${e.oldText}  →  ${e.newText}\n`)
    }
    opts.writeStdout(
      opts.dryRun
        ? `${plan.edits.length} edit(s) — dry run, nothing written\n`
        : `${plan.edits.length} edit(s) in ${written.length} file(s)\n`,
    )
  }
  return { exitCode: 0 }
}

// 1-based, like every other location the CLI prints.
function location(cwd: string, e: FileEdit) {
  return {
    path: relative(cwd, e.path),
    line: e.range.start.line + 1,
    col: e.range.start.character + 1,
  }
}
