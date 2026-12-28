import { type Extension, type Range, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'

// The pieces of text the pair is pointing at in this file. Each is marked
// where it first occurs, and not at all while the file does not contain it.
export const setMarks = StateEffect.define<ReadonlyArray<string>>()

const marksField = StateField.define<ReadonlyArray<string>>({
  create: () => [],
  update(marks, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) return e.value
    return marks
  },
})

const mark = Decoration.mark({ class: 'cm-pair-mark' })

const markDecorations = EditorView.decorations.compute([marksField, 'doc'], (state) => {
  const text = state.doc.toString()
  const ranges: Range<Decoration>[] = []
  for (const wanted of state.field(marksField)) {
    const from = wanted === '' ? -1 : text.indexOf(wanted)
    if (from >= 0) ranges.push(mark.range(from, from + wanted.length))
  }
  return Decoration.set(ranges, true)
})

// Marks the text handed to a view with the `setMarks` effect. The look is in
// Editor.astro.
export function marksExtension(): Extension {
  return [marksField, markDecorations]
}
