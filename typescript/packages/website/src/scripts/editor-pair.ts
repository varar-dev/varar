import {
  type Condition,
  currentSay,
  factsOf,
  type HintSpec,
  holds,
  PHASES,
  phaseAt,
  type RunState,
  type SaySpec,
} from '../lib/editor-state.ts'

// The pair: a panel under an <Editor> that talks the reader through a
// tutorial, one <Say> at a time. The script is the editor's <Say> children,
// already in the page as HTML (so it reads without this file: no JavaScript,
// search, agents, print). Here one <Say> is shown at a time, and the pair
// moves on when the reader answers it or the editor gets where it asked.
// The rules are in lib/editor-state.ts; the authoring side is Say.astro.

// What the pair needs from the editor it sits under.
export type PairHost = {
  // The uri of a file by name; of the oath when no name is given.
  uriOf(name: string | undefined): string | undefined
  nameOf(uri: string): string
  activeUri(): string
  // Whether the file has a tab in the language on display.
  isVisible(uri: string): boolean
  // Type the version with that label into the file.
  apply(uri: string, label: string): void
  // Mark these pieces of text, per file uri, and nothing else.
  mark(marks: ReadonlyMap<string, ReadonlyArray<string>>): void
  // Draw attention to that file's tab; to none when undefined.
  pointAt(uri: string | undefined): void
  // Put every file back as the page had it.
  reset(): void
}

export type Pair = {
  // The editor ran: here is where it stands now.
  follow(state: RunState): void
  // Something else changed (the open tab, the language on display).
  refresh(): void
}

type Say = SaySpec & {
  readonly el: HTMLElement
  readonly uri: string | undefined
  readonly whenEls: ReadonlyArray<HTMLElement>
  readonly hintEls: ReadonlyArray<HTMLElement>
}

const json = <T>(text: string | undefined, fallback: T): T => (text ? JSON.parse(text) : fallback)

function readSays(editorEl: HTMLElement, host: PairHost): Say[] {
  return [...editorEl.querySelectorAll<HTMLElement>('.fe-say')].map((el) => {
    const own = json<Partial<SaySpec>>(el.dataset.say, {})
    const whenEls = [...el.querySelectorAll<HTMLElement>('[data-when]')]
    const hintEls = [...el.querySelectorAll<HTMLElement>('[data-hint]')]
    return {
      ...own,
      answers: [...el.querySelectorAll<HTMLElement>('[data-answer]')].map(
        (a) => a.dataset.answer ?? '',
      ),
      whens: whenEls.map((w) => json<Condition>(w.dataset.when, {})),
      hints: hintEls.map((h) => json<HintSpec>(h.dataset.hint, {})),
      el,
      uri: host.uriOf(own.file),
      whenEls,
      hintEls,
    }
  })
}

const PHASE_WORDS: Readonly<Record<string, string>> = {
  use: 'Use',
  modify: 'Modify',
  create: 'Create',
}

// What the help button offers next, from what the next <Hint> does.
function helpLabel(hint: HintSpec): string {
  if (hint.apply !== undefined) return 'Type it for me'
  return hint.mark !== undefined ? 'Show me where' : 'Give me a hint'
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  return node
}

export function mountPair(editorEl: HTMLElement, host: PairHost): Pair | undefined {
  const says = readSays(editorEl, host)
  const first = says[0]
  if (!first) return undefined

  // The chrome around the script: who is talking and where the lesson is,
  // then the words, then what the reader can press.
  const panel = el('section', 'fe-pair')
  panel.setAttribute('aria-label', 'Your pair')
  const head = el('div', 'fe-pair-head')
  head.append(el('strong', 'fe-pair-who', 'Your pair'))
  const chips = says.some((s) => s.phase !== undefined)
    ? PHASES.map((phase) => {
        const chip = el('span', 'fe-pair-phase', PHASE_WORDS[phase])
        head.append(chip)
        return { phase, chip }
      })
    : []
  // Polite: a screen reader hears the pair without the caret leaving the code.
  const words = el('div', 'fe-pair-words')
  words.setAttribute('aria-live', 'polite')
  words.tabIndex = -1
  first.el.before(panel)
  words.append(...says.map((s) => s.el))
  const foot = el('div', 'fe-pair-foot')
  const where = el('span', 'fe-pair-where')
  const helpBtn = el('button', 'fe-pair-help')
  helpBtn.type = 'button'
  const againBtn = el('button', 'fe-pair-again', 'Start over')
  againBtn.type = 'button'
  foot.append(where, helpBtn, againBtn)
  panel.append(head, words, foot)
  // From here on the script shows one <Say> at a time, not as a list.
  editorEl.dataset.guided = ''

  let state: RunState | undefined
  let answers: Readonly<Record<string, string>> = {}
  let index = 0
  let rungs = 0 // how many of the current <Say>'s hints the reader has asked for

  function render(): void {
    const facts = factsOf(state, host.nameOf(host.activeUri()), answers)
    const now = currentSay(says, index, facts)
    if (now !== index) rungs = 0
    index = now
    const say = says[index] as Say

    for (const s of says) s.el.toggleAttribute('data-current', s === say)
    say.whenEls.forEach((w, i) => {
      w.hidden = !holds(facts, say.whens[i] ?? {})
    })
    // One thing at a time: only the latest hint asked for.
    say.hintEls.forEach((h, i) => {
      h.toggleAttribute('data-given', i === rungs - 1)
    })
    const phase = phaseAt(says, index)
    for (const { phase: p, chip } of chips) {
      if (p === phase) chip.setAttribute('aria-current', 'step')
      else chip.removeAttribute('aria-current')
    }

    const next = say.hints[rungs]
    helpBtn.hidden = next === undefined
    if (next) helpBtn.textContent = helpLabel(next)
    againBtn.hidden = index === 0 && Object.keys(answers).length === 0

    const marks = [say.mark, ...say.hints.slice(0, rungs).map((h) => h.mark)].filter(
      (m): m is string => m !== undefined,
    )
    host.mark(new Map(say.uri ? [[say.uri, marks]] : []))
    // The work is in another tab: say so, and point at it. Not when that
    // tab is hidden because the reader chose another language.
    const elsewhere =
      say.uri !== undefined && say.uri !== host.activeUri() && host.isVisible(say.uri)
    const waiting = say.ask === undefined && say.until !== undefined
    const point = elsewhere && (waiting || marks.length > 0)
    host.pointAt(point ? say.uri : undefined)
    where.textContent = point && say.uri ? `Open ${host.nameOf(say.uri)}` : ''
  }

  for (const say of says) {
    for (const btn of say.el.querySelectorAll<HTMLElement>('[data-answer]')) {
      btn.addEventListener('click', () => {
        if (say.ask === undefined) return
        answers = { ...answers, [say.ask]: btn.dataset.answer ?? '' }
        render()
        // The button just pressed is gone: keep the keyboard on the pair.
        words.focus()
      })
    }
  }

  helpBtn.addEventListener('click', () => {
    const say = says[index] as Say
    const hint = say.hints[rungs]
    if (!hint) return
    rungs += 1
    if (hint.apply !== undefined && say.uri) host.apply(say.uri, hint.apply)
    render()
    if (helpBtn.hidden) words.focus()
  })

  againBtn.addEventListener('click', () => {
    answers = {}
    index = 0
    rungs = 0
    // What the editor was doing is over; wait for the run the reset starts.
    state = undefined
    host.reset()
    render()
    words.focus()
  })

  render()
  return {
    follow(next) {
      state = next
      render()
    },
    refresh: render,
  }
}
