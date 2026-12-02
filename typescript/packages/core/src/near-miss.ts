import type { Doc } from './ast.ts'
import { findHits } from './matcher.ts'
import { liftSpan } from './plan.ts'
import { addStep, type Registry, type StepRegistration } from './registry.ts'
import { splitSentences } from './sentences.ts'
import { lineIndex, type Span } from './span.ts'

// A sentence that would match a step if it didn't start with a capital letter
// (#118). Matching is case-sensitive, step expressions are conventionally
// lowercase, and English capitalises the first word, so a sentence that opens
// with a step silently becomes prose — splitting the example it belonged to,
// or leaving an example that passes while asserting less.
export type NearMiss = {
  // The text the step would match, from the sentence's capital letter on.
  readonly span: Span
  readonly stepDef: StepRegistration
  // The expression with the sentence's capitalised first word prepended as an
  // alternative — `The/the visitor …` — when that expression is verified to
  // match the sentence as written. Absent when no such fix is safe to offer.
  readonly suggestion?: NearMissFix
}

export type NearMissFix = {
  // The text to insert at the very start of the expression: `The/`.
  readonly prefix: string
  // The whole expression after the fix: `The/the visitor checks out`.
  readonly expression: string
}

// Every near miss in a document: each sentence of each text block whose first
// letter (past any leading markup) is uppercase, where lower-casing that one
// letter makes a step match starting there that did not match there before.
// Pure. Only authoring tools report these (`varar lint`, the language server):
// the matcher itself never relaxes case.
export function findNearMisses(doc: Doc, registry: Registry): ReadonlyArray<NearMiss> {
  const lines = lineIndex(doc.source)
  const out: NearMiss[] = []
  for (const example of doc.examples) {
    for (const block of example.body) {
      if (block.kind !== 'paragraph' && block.kind !== 'list_item' && block.kind !== 'blockquote') {
        continue
      }
      for (const sentence of splitSentences(block.text)) {
        // The sentence's first letter, past any leading markup (`**The …`):
        // the markup is part of what the matcher sees, so a step can open
        // right after it.
        const at = sentence.text.search(/\p{L}/u)
        if (at === -1) continue
        const [first] = sentence.text.slice(at)
        if (first === undefined) continue
        const lowered = first.toLowerCase()
        if (lowered === first) continue
        const startsHere = (h: { readonly matchStart: number }) => h.matchStart === at
        const asWritten = findHits(sentence.text, registry).filter(startsHere)
        const relaxed = `${sentence.text.slice(0, at)}${lowered}${sentence.text.slice(at + first.length)}`
        for (const hit of findHits(relaxed, registry).filter(startsHere)) {
          if (asWritten.some((h) => h.stepDef === hit.stepDef)) continue
          const start = sentence.startOffset
          const suggestion = alternationFix(hit.stepDef.expression, sentence.text, at, registry)
          out.push({
            span: liftSpan(lines, block, start + at, start + hit.matchEnd),
            stepDef: hit.stepDef,
            ...(suggestion ? { suggestion } : {}),
          })
        }
      }
    }
  }
  return out
}

// Prepend the sentence's own first word, as written, as an alternative to the
// expression's first word: `the visitor …` becomes `The/the visitor …`, and an
// existing alternation `a/the visitor …` becomes `The/a/the visitor …`. Offered
// only when the word is plain letters and the fixed expression is verified to
// match the sentence where the word starts (`at`).
function alternationFix(
  expression: string,
  sentence: string,
  at: number,
  registry: Registry,
): NearMissFix | undefined {
  const word = /^\p{L}+/u.exec(sentence.slice(at))?.[0]
  if (word === undefined) return undefined
  const fixed = `${word}/${expression}`
  let trial: Registry
  try {
    trial = addStep(
      { ...registry, steps: [] },
      {
        expression: fixed,
        expressionSourceFile: '',
        expressionSourceLine: 0,
        kind: 'stimulus',
        handler: () => {},
      },
    )
  } catch {
    return undefined
  }
  if (!findHits(sentence, trial).some((h) => h.matchStart === at)) return undefined
  return { prefix: `${word}/`, expression: fixed }
}
