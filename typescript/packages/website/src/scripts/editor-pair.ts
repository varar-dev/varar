import {
  type Condition,
  currentSay,
  factsOf,
  type HintSpec,
  holds,
  pinOf,
  type RunState,
  type SaySpec,
  type Start,
  startAnswers,
  startSay,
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
  // The tab that stands for the file in the language on display.
  shownUri(uri: string): string
  // Type the version with that label into the file.
  apply(uri: string, label: string): void
  // Draw attention to that file's tab; to none when undefined.
  pointAt(uri: string | undefined): void
  // Put every file back as the page had it.
  reset(): void
  // Where the tutorial was when the page was last loaded, if it was pinned.
  pinned(): Start | undefined
  // Where the tutorial stands now, for pinning.
  pin(at: Start): void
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

// What the help button offers next, from what the next <Hint> does.
function helpLabel(hint: HintSpec): string {
  if (hint.apply !== undefined) return 'Type it for me'
  return 'Give me a hint'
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

  // The chrome around the script: the words, then what the reader can press.
  const panel = el('section', 'fe-pair')
  panel.setAttribute('aria-label', 'Your pair')
  // Polite: a screen reader hears the pair without the caret leaving the code.
  const words = el('div', 'fe-pair-words')
  words.setAttribute('aria-live', 'polite')
  words.tabIndex = -1
  first.el.before(panel)
  words.append(...says.map((s) => s.el))
  const foot = el('div', 'fe-pair-foot')
  // For a screen reader: the flag above the tab is only drawn.
  const where = el('span', 'fe-pair-where')
  where.setAttribute('role', 'status')
  const helpBtn = el('button', 'fe-pair-help')
  helpBtn.type = 'button'
  const againBtn = el('button', 'fe-pair-again', 'Start over')
  againBtn.type = 'button'
  foot.append(helpBtn)
  panel.append(words, where, foot, againBtn)
  // From here on the script shows one <Say> at a time, not as a list.
  editorEl.dataset.guided = ''

  let state: RunState | undefined
  // Where the page says to start; "Start over" comes back to it.
  const start: Start = json(editorEl.dataset.start, {})
  // The first time, a pin wins over it.
  const begin = host.pinned() ?? start
  let answers: Readonly<Record<string, string>> = startAnswers(says, begin)
  let index = startSay(says, begin)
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

    const next = say.hints[rungs]
    helpBtn.hidden = next === undefined
    if (next) helpBtn.textContent = helpLabel(next)
    // Nothing to start over from while the reader is where the page started.
    againBtn.hidden =
      index === startSay(says, start) &&
      Object.keys(answers).length === Object.keys(startAnswers(says, start)).length

    // What this is about is in another tab: say so, and point at it. In
    // another language that is the tab standing for the file. That holds for
    // the last thing said too (the reader goes back to see the oath kept),
    // but not for a question, which is answered right here.
    const tab = say.uri === undefined ? undefined : host.shownUri(say.uri)
    const elsewhere = tab !== undefined && tab !== host.activeUri()
    const point = elsewhere && say.ask === undefined ? tab : undefined
    host.pointAt(point)
    where.textContent = point ? `Open ${host.nameOf(point)}` : ''
    // "Start over" shares the last row of buttons. With no buttons it gets its own.
    panel.toggleAttribute('data-bare', say.answers.length === 0 && !next)
    // Not before the first run: the files are not known to be anything yet.
    if (state) host.pin(pinOf(say, state.versions, answers, host.nameOf(host.activeUri())))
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
    const into = hint.file === undefined ? say.uri : host.uriOf(hint.file)
    if (hint.apply !== undefined && into) host.apply(into, hint.apply)
    render()
    if (helpBtn.hidden) words.focus()
  })

  againBtn.addEventListener('click', () => {
    answers = startAnswers(says, start)
    index = startSay(says, start)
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
