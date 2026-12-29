import { type Extension, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view'

// The caret shown while text is typed for the reader. The editor's own caret
// only shows while the editor has focus and can be edited; this one is drawn
// in the text itself, so it shows in a read-only file and after the reader
// pressed a button outside the editor.

// Where the caret is; null takes it away.
export const setReplayCaret = StateEffect.define<number | null>()

class CaretWidget extends WidgetType {
  toDOM(): HTMLElement {
    const el = document.createElement('span')
    el.className = 'cm-replay-caret'
    el.setAttribute('aria-hidden', 'true')
    return el
  }
}
const caret = Decoration.widget({ widget: new CaretWidget(), side: 1 })

const caretField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    let next = deco.map(tr.changes)
    for (const e of tr.effects) {
      if (!e.is(setReplayCaret)) continue
      next =
        e.value === null
          ? Decoration.none
          : Decoration.set([caret.range(Math.min(e.value, tr.newDoc.length))])
    }
    return next
  },
  provide: (f) => EditorView.decorations.from(f),
})

const caretTheme = EditorView.baseTheme({
  // No width of its own, so the text does not move when it comes and goes.
  '.cm-replay-caret': {
    display: 'inline-block',
    width: '0',
    height: '1.25em',
    margin: '0 -1px',
    borderLeft: '2px solid var(--varar-red, currentColor)',
    verticalAlign: 'text-bottom',
    textIndent: '0',
  },
})

export function replayCaret(): Extension {
  return [caretField, caretTheme]
}
