// Selectors (ADR 0020): what a group is made of. Each is a pure function from
// the project's planned examples to a subset of them. The shell does the
// reading — the config, the selection file's text, the oath paths a glob
// matches, `VARAR_GROUP` — and passes the results in.

// An example as a selector sees it: the oath it is in (project-relative,
// forward slashes — the same spelling `varar.lock` uses), its key, its tags.
export type SelectableExample = {
  readonly oathPath: string
  readonly key: string
  readonly tags: ReadonlyArray<string>
}

// A selector with everything outside the core already read:
// - `glob`: the oath paths its include/exclude globs match, resolved the way
//   `docs` is resolved;
// - `file`: the selection file's path (for messages) and its text;
// - `tag`: the tag names, any one of which selects an example.
export type ResolvedSelector =
  | { readonly select: 'glob'; readonly oathPaths: ReadonlyArray<string> }
  | { readonly select: 'file'; readonly path: string; readonly text: string }
  | { readonly select: 'tag'; readonly tags: ReadonlyArray<string> }

// A selection file line that selects nothing (ADR 0020 §3): the selection
// must never shrink quietly, so the group fails instead. One error carries
// every such line, one per message line, in file order.
export class SelectionError extends Error {
  override readonly name = 'SelectionError'
}

export function isSelectionError(e: unknown): e is SelectionError {
  return e instanceof SelectionError
}

// The examples a selector picks, in the order given.
export function selectExamples<E extends SelectableExample>(
  selector: ResolvedSelector,
  examples: ReadonlyArray<E>,
): ReadonlyArray<E> {
  switch (selector.select) {
    case 'glob': {
      const paths = new Set(selector.oathPaths)
      return examples.filter((ex) => paths.has(ex.oathPath))
    }
    case 'tag': {
      const tags = new Set(selector.tags)
      return examples.filter((ex) => ex.tags.some((t) => tags.has(t)))
    }
    case 'file':
      return selectByFile(selector.path, selector.text, examples)
  }
}

// A selection file has the lines of `varar.lock` (ADR 0017), without its
// header: `path<TAB>key` selects that example, a path alone the whole oath.
// Blank lines and `#` lines are ignored; order and duplicates don't matter.
function selectByFile<E extends SelectableExample>(
  file: string,
  text: string,
  examples: ReadonlyArray<E>,
): ReadonlyArray<E> {
  const wholeOaths = new Set<string>()
  const keys = new Set<string>()
  const errors: string[] = []
  const lines = text.split('\n')
  lines.forEach((raw, i) => {
    const line = raw.replace(/\r$/, '')
    if (line.trim() === '' || line.startsWith('#')) return
    const tab = line.indexOf('\t')
    const where = `${file}:${i + 1}`
    if (tab === -1) {
      if (!examples.some((ex) => ex.oathPath === line)) {
        errors.push(`${where}: no example is in ${line}`)
      }
      wholeOaths.add(line)
      return
    }
    const path = line.slice(0, tab)
    const key = line.slice(tab + 1)
    if (!examples.some((ex) => ex.oathPath === path && ex.key === key)) {
      errors.push(`${where}: no example in ${path} has the key "${key}"`)
    }
    keys.add(`${path}\t${key}`)
  })
  if (errors.length > 0) throw new SelectionError(errors.join('\n'))
  return examples.filter(
    (ex) => wholeOaths.has(ex.oathPath) || keys.has(`${ex.oathPath}\t${ex.key}`),
  )
}

// The selection file line that selects one example, or with no key the whole
// oath: what "add to group" writes, and exactly what selectByFile reads.
export function selectionLine(oathPath: string, key?: string): string {
  return key === undefined ? oathPath : `${oathPath}\t${key}`
}

// A selection file's text with one more line, appended. Unchanged when the
// file already selects it: the same line, or, for an example, a line that
// selects its whole oath. Hand-written lines and comments are kept as they are.
export function addToSelection(text: string, oathPath: string, key?: string): string {
  const line = selectionLine(oathPath, key)
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''))
  if (lines.includes(line) || (key !== undefined && lines.includes(oathPath))) return text
  const base = text === '' || text.endsWith('\n') ? text : `${text}\n`
  return `${base}${line}\n`
}
