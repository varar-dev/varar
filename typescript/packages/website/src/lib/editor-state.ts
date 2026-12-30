import type { OathStatus } from './oath-status.ts'

// Where an <Editor> stands after a run: what the run made of the oath, and
// which named <Version> each versioned file's text currently equals. A file
// whose text equals none of its versions (the reader is mid-edit, or wrote
// something of their own) has no entry.
export type RunState = {
  readonly result: OathStatus | undefined
  // How many examples the last run ran.
  readonly examples: number
  // Whether the last run reported a drifted paragraph.
  readonly drift: boolean
  readonly versions: Readonly<Record<string, string>>
}

// Fired on an <Editor>'s root element after every run (it bubbles), with the
// RunState as `detail`. The same value is left on the element as JSON in
// `data-state`, for a listener that arrives after the first run.
export const EDITOR_STATE_EVENT = 'varar:editor-state'

// The name a page uses for a file: `oath` for the Markdown oath, otherwise the
// file name without its extensions (`src/pharmacy.ts` is `pharmacy`).
export function fileKey(uri: string): string {
  const name = uri.replace(/^.*\//, '')
  return name.endsWith('.md') ? 'oath' : name.replace(/\..*$/, '')
}

const normalise = (text: string): string => text.replace(/\s+$/, '')

// The id of the version `text` equals, ignoring trailing whitespace.
export function matchingVersion(
  versions: ReadonlyArray<{ readonly id: string; readonly doc: string }>,
  text: string,
): string | undefined {
  return versions.find((v) => normalise(v.doc) === normalise(text))?.id
}

// Everything a tutorial script can ask about, as one flat record:
//
//   result   `kept` or `broken`: what the last run made of the oath
//   examples `0`, `1`, …: how many examples the last run ran
//   drift    `true` or `false`: whether the last run reported drift
//   tab      the name of the open file (`pharmacy.ts`)
//   oath, pharmacy, …   the id of the <Version> a versioned file's text equals
//   and every answer the reader gave, under the name its <Say ask="…"> chose.
export type Facts = Readonly<Record<string, string>>

// Everything it names must hold; what it leaves out may be anything.
export type Condition = Readonly<Record<string, string>>

export const RESERVED_FACTS = ['result', 'examples', 'drift', 'tab'] as const

export function factsOf(
  state: RunState | undefined,
  tab: string,
  answers: Readonly<Record<string, string>>,
): Facts {
  return {
    ...(state?.result ? { result: state.result } : {}),
    ...(state ? { examples: String(state.examples), drift: String(state.drift) } : {}),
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
  // The id of a version to type in for the reader.
  readonly apply?: string
  // The file to type it into (`pharmacy.ts`); left out, the <Say>'s file.
  readonly file?: string
}

// One thing the pair says: a <Say>. It is the current one until it is done.
// With `ask` it is done when the reader picks an <Answer>; with `until`, when
// the editor is in that state. With neither it is never done: the last word.
export type SaySpec = {
  // A name for <Editor start> to begin on. A question's `ask` names it too.
  readonly id?: string
  readonly ask?: string
  // A file name (`pharmacy.ts`); left out, the oath. Its tab is pointed out
  // while another is open.
  readonly file?: string
  readonly until?: Condition
  readonly answers: ReadonlyArray<string>
  readonly whens: ReadonlyArray<Condition>
  readonly hints: ReadonlyArray<HintSpec>
}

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

export type EditorFile = {
  readonly name: string
  readonly isOath: boolean
  // The ids of its versions.
  readonly versions: ReadonlyArray<string>
}

// Where an <Editor> starts: `say` names the <Say> to begin on (its id, or its
// ask), a versioned file's name gives the version it holds, and a question's
// name gives the answer already given. What is left out is as the page wrote
// it: the first <Say>, each file's first version, nothing answered.
export type Start = Readonly<Record<string, string>>

const namesOf = (say: SaySpec): ReadonlyArray<string> =>
  [say.id, say.ask].filter((n): n is string => n !== undefined)

// The <Say> a start begins on.
export function startSay(says: ReadonlyArray<SaySpec>, start: Start): number {
  const name = start.say
  if (name === undefined) return 0
  return Math.max(
    0,
    says.findIndex((s) => namesOf(s).includes(name)),
  )
}

// The answers a start has already given.
export function startAnswers(says: ReadonlyArray<SaySpec>, start: Start): Start {
  const asks = new Set(says.flatMap((s) => (s.ask === undefined ? [] : [s.ask])))
  return Object.fromEntries(Object.entries(start).filter(([key]) => asks.has(key)))
}

// A pin is a start written in the page's address, after the #, so that a
// reload comes back to where the tutorial was:
//
//   #say=change-code&oath=never-restock&pharmacy=restock&flaw=no&tab=pharmacy.ts
//
// It also carries `tab`, the open file. Only a development server reads and
// writes it.
export function formatPin(pin: Start): string {
  return new URLSearchParams(pin).toString()
}

// Undefined for an address that carries no pin (none, or a heading's anchor).
export function parsePin(hash: string): Start | undefined {
  const text = hash.replace(/^#/, '')
  if (!text.includes('=')) return undefined
  return Object.fromEntries(new URLSearchParams(text))
}

// Where a tutorial stands, as a pin: the <Say> it is on (when it has a name),
// the version each file holds, the answers given and the open tab.
export function pinOf(
  say: SaySpec | undefined,
  versions: Start,
  answers: Start,
  tab: string,
): Start {
  const name = say && namesOf(say)[0]
  return { ...(name === undefined ? {} : { say: name }), ...versions, ...answers, tab }
}

// Why a start names something the editor does not have.
export function startProblems(
  start: Start,
  says: ReadonlyArray<SaySpec>,
  files: ReadonlyArray<EditorFile>,
): ReadonlyArray<string> {
  const versioned = Object.fromEntries(
    files.filter((f) => f.versions.length >= 2).map((f) => [fileKey(f.name), f.versions]),
  )
  const asks = Object.fromEntries(
    says.flatMap((s) => (s.ask === undefined ? [] : [[s.ask, s.answers] as const])),
  )
  const sayNames = says.flatMap(namesOf)
  return Object.entries(start).flatMap(([key, value]) => {
    const values = key === 'say' ? sayNames : (versioned[key] ?? asks[key])
    if (!values) {
      const known = ['say', ...Object.keys(versioned), ...Object.keys(asks)]
      return [`start sets "${key}", which is none of: ${known.join(', ')}`]
    }
    return values.includes(value)
      ? []
      : [`start: "${key}" cannot be "${value}" (it can be: ${values.join(', ')})`]
  })
}

// Why a script would get stuck or point at nothing. <Editor> fails the build
// on these, because in the browser the pair would just fall silent.
export function scriptProblems(
  says: ReadonlyArray<SaySpec>,
  files: ReadonlyArray<EditorFile>,
): ReadonlyArray<string> {
  const versioned = Object.fromEntries(
    files.filter((f) => f.versions.length >= 2).map((f) => [fileKey(f.name), f.versions]),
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
      if (key === 'examples') {
        return /^\d+$/.test(value) ? [] : [`${what}: "examples" is a number, not "${value}"`]
      }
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
    if (!file) {
      const have = files.map((f) => f.name).join(', ')
      problems.push(`no file "${say.file ?? 'oath'}" (have: ${have})`)
    }
    for (const name of namesOf(say)) {
      if (says.findIndex((s) => namesOf(s).includes(name)) !== i) {
        problems.push(`"${name}" is already the name of another <Say>`)
      }
    }
    if (say.ask !== undefined) {
      if (say.until !== undefined) problems.push('has both ask and until: choose one')
      if (say.answers.length < 2) problems.push(`asks "${say.ask}" with fewer than two <Answer>s`)
      if ((RESERVED_FACTS as ReadonlyArray<string>).includes(say.ask) || versioned[say.ask]) {
        problems.push(`ask="${say.ask}" is already the name of something in the editor`)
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
      if (hint.apply === undefined) {
        if (hint.file !== undefined) problems.push(`<Hint file="${hint.file}"> has no apply`)
        continue
      }
      const into = hint.file === undefined ? file : files.find((f) => f.name === hint.file)
      if (hint.file !== undefined && !into) {
        problems.push(`<Hint apply="${hint.apply}">: no file "${hint.file}"`)
      }
      if (into && !(into.versions.length >= 2 && into.versions.includes(hint.apply))) {
        problems.push(`<Hint apply="${hint.apply}">: ${into.name} has no such version`)
      }
    }
    return problems.map((p) => `<Say> ${i + 1}: ${p}`)
  })
}
