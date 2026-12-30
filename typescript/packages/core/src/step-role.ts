import type { Doc, Example } from './ast.ts'
import type { Span } from './span.ts'

// The role a step definition plays, mirroring concepts/sensors-and-actuators.md:
//   stimulus — drives the software: arranges the quiescent state AND acts on it
//   sensor   — the read-only assertion (the only role that returns for comparison)
// The concepts arrange/act (given/when) remain useful narration in a document,
// but they share one mechanism: a stimulus evolves state, a sensor observes it.
export type StepKind = 'stimulus' | 'sensor'

// Guess the role of a step about to be defined for a selection, from where the
// selection sits in its example: the last sentence is the observation, a
// sensor; anything with a sentence after it drives the software, a stimulus.
// Purely positional — never inspects sentence words (no Given/When/Then
// heuristics), and what follows counts whether a step matches it or not, so a
// fresh paragraph defined top-down comes out stimulus, …, sensor. It is a
// default, not a verdict: the caller offers both roles.
//
// The example is the planned one holding the selection (`planned` — the spans
// of the plan's examples), or, where no step matches yet, the paragraph the
// selection is in; a list is one example (ADR 0022). Tables and doc strings are
// not sentences, so one after the selection leaves it last.
export function inferStepRole(
  doc: Doc,
  planned: ReadonlyArray<Span>,
  selection: { readonly startOffset: number; readonly endOffset: number },
): StepKind {
  const end = exampleEnd(doc, planned, selection.startOffset)
  for (const candidate of doc.examples) {
    if (candidate.span.endOffset <= selection.endOffset) continue
    if (candidate.span.startOffset >= end) break
    if (hasSentenceAfter(doc.source, candidate, selection.endOffset)) return 'stimulus'
  }
  return 'sensor'
}

// Where the example holding `offset` ends. Outside every paragraph that is
// `offset` itself: nothing follows, so the selection is last.
function exampleEnd(doc: Doc, planned: ReadonlyArray<Span>, offset: number): number {
  const holds = (span: Span): boolean => span.startOffset <= offset && offset < span.endOffset
  const example = planned.find(holds)
  const at = doc.examples.findIndex((candidate) => holds(candidate.span))
  let end = Math.max(offset, example?.endOffset ?? 0, doc.examples[at]?.span.endOffset ?? 0)
  if (at === -1 || doc.examples[at]?.body[0]?.kind !== 'list_item') return end
  // The rest of the list the selection is in, matched or not.
  for (const next of doc.examples.slice(at + 1)) {
    if (next.precededByDelimiter || next.body[0]?.kind !== 'list_item') break
    end = Math.max(end, next.span.endOffset)
  }
  return end
}

const WORD = /[\p{L}\p{N}]/u

function hasSentenceAfter(source: string, candidate: Example, offset: number): boolean {
  return candidate.body.some((block) => {
    if (block.kind !== 'paragraph' && block.kind !== 'list_item' && block.kind !== 'blockquote') {
      return false
    }
    // A list marker (`2.`) is not a sentence.
    const start = block.kind === 'list_item' ? block.markerSpan.endOffset : block.span.startOffset
    return WORD.test(source.slice(Math.max(offset, start), block.span.endOffset))
  })
}
