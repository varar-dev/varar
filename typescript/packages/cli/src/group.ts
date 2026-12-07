import { relative, resolve } from 'node:path'
import { openWorkspace } from '@varar/lsp/workspace'

export type GroupOptions = {
  readonly cwd: string
  // `add`, then the group and `<oath>[:<line>]`.
  readonly args: ReadonlyArray<string>
  readonly json: boolean
  readonly writeStdout: (s: string) => void
  readonly writeStderr: (s: string) => void
}

export type GroupResult = { readonly exitCode: number }

const USAGE = 'Usage: varar group add <group> <oath>[:<line>] [--json]\n'

/**
 * Add an example, or a whole oath, to a group whose selector is a selection
 * file (ADR 0020). The line written is the example's `varar.lock` line, taken
 * from the plan, so it always selects what was pointed at. Nobody should type
 * one by hand.
 */
export async function runGroup(opts: GroupOptions): Promise<GroupResult> {
  const [sub, group, target] = opts.args
  if (sub !== 'add' || group === undefined || target === undefined) {
    opts.writeStderr(USAGE)
    return { exitCode: 2 }
  }
  const { path, line } = parseTarget(target)
  if (path === '') {
    opts.writeStderr(USAGE)
    return { exitCode: 2 }
  }
  const workspace = await openWorkspace(opts.cwd)
  const result = await workspace.addToGroup(group, resolve(opts.cwd, path), line)
  if (!result.ok) {
    if (opts.json)
      opts.writeStdout(`${JSON.stringify({ ok: false, error: result.error }, null, 2)}\n`)
    else opts.writeStderr(`varar: ${result.error}\n`)
    return { exitCode: 1 }
  }
  const file = relative(opts.cwd, result.file)
  if (opts.json) {
    const out = { ok: true, file, line: result.line, changed: result.changed }
    opts.writeStdout(`${JSON.stringify(out, null, 2)}\n`)
  } else {
    const shown = result.line.replace('\t', '  ')
    opts.writeStdout(
      result.changed
        ? `${file}: added ${shown}\n`
        : `${file}: group "${group}" already selects ${shown}\n`,
    )
  }
  return { exitCode: 0 }
}

// `varar/library.md:12` → the path and line; a path alone is the whole oath.
// Only a trailing `:<digits>` is a line, so a Windows drive letter stays put.
export function parseTarget(target: string): {
  readonly path: string
  readonly line: number | undefined
} {
  const m = /^(.*):(\d+)$/.exec(target)
  return m ? { path: m[1] ?? '', line: Number(m[2]) } : { path: target, line: undefined }
}
