// The parts of a setup that are the same in every language.
import type { InitStep, ProjectView } from './types.ts'

export const OATH_PATH = 'varar/deep-thought.md'

export const OATH = `# Deep Thought

You're really not going to like it.

The answer to the great question of life, the universe and everything is 42.

It was a tough assignment.
`

// Oaths always live in varar/; the steps glob is the language's own.
export function config(stepsGlob: string): string {
  return `{
  "docs": { "include": ["varar/**/*.md"], "exclude": [] },
  "steps": ["${stepsGlob}"]
}
`
}

// init never overwrites: a file that is there stays as it is.
export function createIfAbsent(project: ProjectView, path: string, content: string): InitStep {
  return project.paths.has(path)
    ? { kind: 'skip', path, why: 'already exists' }
    : { kind: 'create', path, content }
}

// Add one line to a file of line entries, unless a line matching `present` is
// there. A missing file is created only when `create` says Varar needs it.
function ensureLine(
  project: ProjectView,
  path: string,
  line: string,
  present: RegExp,
  create: boolean,
): ReadonlyArray<InitStep> {
  const source = project.read(path)
  if (source === undefined) return create ? [{ kind: 'create', path, content: `${line}\n` }] : []
  if (present.test(source)) return [{ kind: 'skip', path, why: `already has ${line}` }]
  const sep = source.length === 0 || source.endsWith('\n') ? '' : '\n'
  return [{ kind: 'update', path, content: `${source}${sep}${line}\n`, what: `added ${line}` }]
}

// The config, the first oath and its steps, then the two git files.
//
// varar.lock holds one paragraph per line, so git can merge it by keeping both
// sides' lines (ADR 0017): .gitattributes is created when missing. Run records
// in .varar/ are build output, but creating an ignore file is not init's call:
// .gitignore is only added to.
export function commonSteps(
  project: ProjectView,
  stepsGlob: string,
  stepsPath: string,
  steps: string,
): ReadonlyArray<InitStep> {
  return [
    createIfAbsent(project, 'varar.config.json', config(stepsGlob)),
    createIfAbsent(project, OATH_PATH, OATH),
    createIfAbsent(project, stepsPath, steps),
    ...ensureLine(project, '.gitignore', '.varar/', /^\.varar\/?$/m, false),
    ...ensureLine(
      project,
      '.gitattributes',
      'varar.lock merge=union',
      /^varar\.lock\s+merge=union\s*$/m,
      true,
    ),
  ]
}

// Insert `insertion` right after the only occurrence of `anchor`. Null unless
// the anchor appears exactly once: with two, a string edit cannot know which
// one is meant, and guessing corrupts a file the user wrote.
export function insertAfterSole(source: string, anchor: string, insertion: string): string | null {
  const first = source.indexOf(anchor)
  if (first === -1) return null
  if (source.indexOf(anchor, first + anchor.length) !== -1) return null
  return source.slice(0, first + anchor.length) + insertion + source.slice(first + anchor.length)
}
