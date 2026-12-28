import type { OathStatus } from './oath-status.ts'

// Where an <Editor> stands after a run: what the run made of the oath, and
// which named <Version> each versioned file's text currently equals. A file
// whose text equals none of its versions (the reader is mid-edit, or wrote
// something of their own) has no entry.
export type RunState = {
  readonly result: OathStatus | undefined
  // Whether the last run reported a drifted paragraph.
  readonly drift: boolean
  readonly versions: Readonly<Record<string, string>>
}

// Fired on an <Editor>'s root element after every run (it bubbles), with the
// RunState as `detail`. The same value is left on the element as JSON in
// `data-state`, for a listener that arrives after the first run.
export const EDITOR_STATE_EVENT = 'varar:editor-state'

// The name a page uses for a file: `oath` for the Markdown oath, otherwise the
// file name without its extensions (`src/store.ts` is `store`).
export function fileKey(uri: string): string {
  const name = uri.replace(/^.*\//, '')
  return name.endsWith('.md') ? 'oath' : name.replace(/\..*$/, '')
}

const normalise = (text: string): string => text.replace(/\s+$/, '')

// The label of the version `text` equals, ignoring trailing whitespace.
export function matchingVersion(
  versions: ReadonlyArray<{ readonly label: string; readonly doc: string }>,
  text: string,
): string | undefined {
  return versions.find((v) => normalise(v.doc) === normalise(text))?.label
}

// Everything a tutorial script can ask about, as one flat record:
//
//   result   `kept` or `broken`: what the last run made of the oath
//   drift    `true` or `false`: whether the last run reported drift
//   tab      the name of the open file (`store.ts`)
//   oath, store, …   the label of the <Version> a versioned file's text equals
//   and every answer the reader gave, under the name its <Say ask="…"> chose.
export type Facts = Readonly<Record<string, string>>

// Everything it names must hold; what it leaves out may be anything.
export type Condition = Readonly<Record<string, string>>

export const RESERVED_FACTS = ['result', 'drift', 'tab'] as const

export function factsOf(
  state: RunState | undefined,
  tab: string,
  answers: Readonly<Record<string, string>>,
): Facts {
  return {
    ...(state?.result ? { result: state.result } : {}),
    ...(state ? { drift: String(state.drift) } : {}),
    ...state?.versions,
    tab,
    ...answers,
  }
}

export function holds(facts: Facts, condition: Condition): boolean {
  return Object.entries(condition).every(([key, value]) => facts[key] === value)
}

// One rung of help. Each press of the help button gives the next one.
export type HintSpec = {
  // Text in the step's file to mark.
  readonly mark?: string
  // The label of a version of the step's file to type in for the reader.
  readonly apply?: string
}

// One thing the pair says: a <Say>. It is the current one until it is done.
// With `ask` it is done when the reader picks an <Answer>; with `until`, when
// the editor is in that state. With neither it is never done: the last word.
export type SaySpec = {
  readonly phase?: string
  readonly ask?: string
  // A file name (`store.ts`); left out, the oath. Its tab is pointed out
  // while another is open.
  readonly file?: string
  // Text in that file to mark for as long as this is the current <Say>.
  readonly mark?: string
  readonly until?: Condition
  readonly answers: ReadonlyArray<string>
  readonly whens: ReadonlyArray<Condition>
  readonly hints: ReadonlyArray<HintSpec>
}

export const PHASES = ['use', 'modify', 'create'] as const

export function isDone(say: SaySpec, facts: Facts): boolean {
  if (say.ask !== undefined) return facts[say.ask] !== undefined
  return say.until !== undefined && holds(facts, say.until)
}

// The <Say> to show: the first one from `from` on that is not done. The pair
// never goes back, and it skips what the reader has already done.
export function currentSay(says: ReadonlyArray<SaySpec>, from: number, facts: Facts): number {
  let i = from
  while (i < says.length - 1 && isDone(says[i] as SaySpec, facts)) i++
  return i
}

// The phase showing at `index`: a <Say> without one is in the phase before it.
export function phaseAt(says: ReadonlyArray<SaySpec>, index: number): string | undefined {
  return says.slice(0, index + 1).findLast((s) => s.phase !== undefined)?.phase
}

export type EditorFile = {
  readonly name: string
  readonly isOath: boolean
  // Text of every version of the file (one entry when it has no versions).
  readonly docs: ReadonlyArray<string>
  readonly labels: ReadonlyArray<string>
}

// Why a script would get stuck or point at nothing. <Editor> fails the build
// on these, because in the browser the pair would just fall silent.
export function scriptProblems(
  says: ReadonlyArray<SaySpec>,
  files: ReadonlyArray<EditorFile>,
): ReadonlyArray<string> {
  const versioned = Object.fromEntries(
    files.filter((f) => f.labels.length >= 2).map((f) => [fileKey(f.name), f.labels]),
  )
  const asks = Object.fromEntries(
    says.flatMap((s) => (s.ask === undefined ? [] : [[s.ask, s.answers] as const])),
  )
  const allowed = (key: string): ReadonlyArray<string> | undefined => {
    if (key === 'result') return ['kept', 'broken']
    if (key === 'drift') return ['true', 'false']
    if (key === 'tab') return files.map((f) => f.name)
    return versioned[key] ?? asks[key]
  }
  const conditionProblems = (what: string, condition: Condition): string[] =>
    Object.entries(condition).flatMap(([key, value]) => {
      const values = allowed(key)
      if (!values) {
        const known = [...RESERVED_FACTS, ...Object.keys(versioned), ...Object.keys(asks)]
        return [`${what} asks about "${key}", which is none of: ${known.join(', ')}`]
      }
      return values.includes(value)
        ? []
        : [`${what}: "${key}" is never "${value}" (it can be: ${values.join(', ')})`]
    })

  return says.flatMap((say, i) => {
    const problems: string[] = []
    const file = files.find((f) => (say.file === undefined ? f.isOath : f.name === say.file))
    const marked = (text: string): void => {
      if (file && !file.docs.some((d) => d.includes(text))) {
        problems.push(`no version of ${file.name} contains "${text}"`)
      }
    }
    if (!file) {
      const have = files.map((f) => f.name).join(', ')
      problems.push(`no file "${say.file ?? 'oath'}" (have: ${have})`)
    }
    if (say.phase !== undefined && !(PHASES as ReadonlyArray<string>).includes(say.phase)) {
      problems.push(`phase "${say.phase}" is none of: ${PHASES.join(', ')}`)
    }
    if (say.mark !== undefined) marked(say.mark)
    if (say.ask !== undefined) {
      if (say.until !== undefined) problems.push('has both ask and until: choose one')
      if (say.answers.length < 2) problems.push(`asks "${say.ask}" with fewer than two <Answer>s`)
      if ((RESERVED_FACTS as ReadonlyArray<string>).includes(say.ask) || versioned[say.ask]) {
        problems.push(`ask="${say.ask}" is already the name of something in the editor`)
      }
      if (says.findIndex((s) => s.ask === say.ask) !== i) {
        problems.push(`ask="${say.ask}" is asked twice`)
      }
    } else {
      if (say.answers.length > 0) problems.push('has <Answer>s but no ask')
      if (say.until === undefined && i < says.length - 1) {
        problems.push('has neither ask nor until, so the pair would never get past it')
      }
    }
    if (say.until) problems.push(...conditionProblems('until', say.until))
    // Someone who cannot make the edit must not be left stuck.
    const editing = say.ask === undefined && say.until && say.until.tab === undefined
    if (editing && say.hints.at(-1)?.apply === undefined) {
      problems.push('waits for an edit, so its last <Hint> must have apply ("type it for me")')
    }
    for (const when of say.whens) problems.push(...conditionProblems('<When>', when))
    for (const hint of say.hints) {
      if (hint.mark !== undefined) marked(hint.mark)
      if (
        hint.apply !== undefined &&
        file &&
        !(file.labels.length >= 2 && file.labels.includes(hint.apply))
      ) {
        problems.push(`<Hint apply="${hint.apply}">: ${file.name} has no such version`)
      }
    }
    return problems.map((p) => `<Say> ${i + 1}: ${p}`)
  })
}
