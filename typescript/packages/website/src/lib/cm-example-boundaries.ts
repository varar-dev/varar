import { LSPPlugin } from '@codemirror/lsp-client'
import { type Extension, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin } from '@codemirror/view'
import { onDidIndex } from './cm-semantic-tokens.ts'

// A line above the first line of every example and one under its last, so a
// reader sees which paragraphs run together as one example. The language
// server knows where they are (`var/examples`); this asks again whenever it
// has reindexed.

type ExampleRange = {
  readonly range: {
    readonly start: { readonly line: number }
    readonly end: { readonly line: number }
  }
}

const setBoundaries = StateEffect.define<DecorationSet>()

const boundaryField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) if (e.is(setBoundaries)) return e.value
    return deco.map(tr.changes)
  },
  provide: (f) => EditorView.decorations.from(f),
})

const START = Decoration.line({ class: 'cm-example-start' })
const END = Decoration.line({ class: 'cm-example-end' })
const ONLY = Decoration.line({ class: 'cm-example-start cm-example-end' })

// Pure: the decorations for these examples in a document of this shape. An
// example that no longer fits is of a text the reader has since changed, and
// is left out: the next answer is on its way.
export function boundaryDecorations(
  doc: { readonly lines: number; line(n: number): { readonly from: number } },
  examples: ReadonlyArray<ExampleRange>,
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  let last = -1
  for (const { range } of examples) {
    const first = range.start.line
    const end = range.end.line
    if (first <= last || end < first || end >= doc.lines) continue
    last = end
    if (first === end) {
      const at = doc.line(first + 1).from
      builder.add(at, at, ONLY)
      continue
    }
    const from = doc.line(first + 1).from
    const to = doc.line(end + 1).from
    builder.add(from, from, START)
    builder.add(to, to, END)
  }
  return builder.finish()
}

const boundaryPlugin = ViewPlugin.fromClass(
  class {
    private readonly stop: () => void
    private asked = 0

    constructor(readonly view: EditorView) {
      this.stop = onDidIndex(() => void this.ask())
      void this.ask()
    }

    destroy() {
      this.stop()
    }

    async ask() {
      const lsp = LSPPlugin.get(this.view)
      if (!lsp) return
      const mine = ++this.asked
      const examples = (await lsp.client.request('var/examples', {
        uri: lsp.uri,
      })) as ReadonlyArray<ExampleRange> | null
      // A later question is already out: its answer is the one to show.
      if (mine !== this.asked || !examples) return
      this.view.dispatch({
        effects: setBoundaries.of(boundaryDecorations(this.view.state.doc, examples)),
      })
    }
  },
)

const LINE = 'var(--ed-example-boundary, color-mix(in srgb, currentColor 28%, transparent))'

const boundaryTheme = EditorView.baseTheme({
  // A shadow, not a border: a border would make the line a pixel taller.
  '.cm-line.cm-example-start': { boxShadow: `inset 0 1px 0 ${LINE}` },
  '.cm-line.cm-example-end': { boxShadow: `inset 0 -1px 0 ${LINE}` },
  '.cm-line.cm-example-start.cm-example-end': {
    boxShadow: `inset 0 1px 0 ${LINE}, inset 0 -1px 0 ${LINE}`,
  },
})

// For an oath's editor, next to the language server's plugin.
export function exampleBoundaries(): Extension {
  return [boundaryField, boundaryPlugin, boundaryTheme]
}
