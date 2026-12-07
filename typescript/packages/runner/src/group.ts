import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { type Config, findFiles, toOathPath } from '@varar/config'
import type { ResolvedSelector } from '@varar/core'

// The shell half of ADR 0020: which group this run picked, and its selector
// with everything outside the core already read. The core's selectExamples does
// the picking.

// The group `VARAR_GROUP` names, or undefined when it is unset or empty — then
// every example runs.
export function groupFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const group = env.VARAR_GROUP
  return group === undefined || group === '' ? undefined : group
}

// A run that picks a group the config does not declare must fail before any
// example runs — never fall back to running everything, or nothing.
export function unknownGroupMessage(group: string, declared: ReadonlyArray<string>): string {
  const names = [...declared].sort()
  return (
    `VARAR_GROUP=${group} names no group in varar.config.json` +
    (names.length === 0 ? ' (it declares no groups)' : ` (declared: ${names.join(', ')})`)
  )
}

// The selector of `group`, resolved against the project at `cwd`:
// - glob: the discovered oaths its globs match, as `docs` is matched;
// - file: the selection file's text;
// - tag: the tags.
// `oathPaths` are the discovered oaths (POSIX, relative to `cwd`): a glob never
// selects an oath `docs` does not discover. Throws for an undeclared group or
// a missing selection file.
export function resolveGroup(
  cwd: string,
  config: Pick<Config, 'groups'>,
  group: string,
  oathPaths: ReadonlyArray<string>,
): ResolvedSelector {
  const selector = config.groups[group]
  if (selector === undefined) {
    throw new Error(unknownGroupMessage(group, Object.keys(config.groups)))
  }
  switch (selector.select) {
    case 'glob': {
      const discovered = new Set(oathPaths)
      const matched = findFiles(cwd, selector.include, selector.exclude).map((abs) =>
        toOathPath(cwd, abs),
      )
      return { select: 'glob', oathPaths: matched.filter((p) => discovered.has(p)) }
    }
    case 'file': {
      const abs = resolve(cwd, selector.path)
      if (!existsSync(abs)) {
        throw new Error(`${selector.path}: the selection file of group "${group}" does not exist`)
      }
      return { select: 'file', path: selector.path, text: readFileSync(abs, 'utf8') }
    }
    case 'tag':
      return { select: 'tag', tags: selector.tags }
  }
}

// An adapter that plans one oath at a time selects from that oath's examples
// alone. A selection file's lines for OTHER oaths would then be reported as
// selecting nothing, so each oath gets the file with every other oath's lines
// blanked — line numbers stay those of the file, so messages still point at
// the right line. Lines naming no discovered oath belong to no oath's share:
// `strayLines` keeps only those, for the adapter to check once against no
// examples at all.
export function selectionFileShare(text: string, oathPath: string): string {
  return keepLines(text, (oath) => oath === oathPath)
}

export function strayLines(text: string, oathPaths: ReadonlyArray<string>): string {
  const known = new Set(oathPaths)
  return keepLines(text, (oath) => !known.has(oath))
}

function keepLines(text: string, keep: (oath: string) => boolean): string {
  return text
    .split('\n')
    .map((line) => {
      const oath = lineOath(line)
      return oath !== undefined && keep(oath) ? line : ''
    })
    .join('\n')
}

// The oath a selection file line names, or undefined for a blank or `#` line.
function lineOath(raw: string): string | undefined {
  const line = raw.replace(/\r$/, '')
  if (line.trim() === '' || line.startsWith('#')) return undefined
  const tab = line.indexOf('\t')
  return tab === -1 ? line : line.slice(0, tab)
}
