import type { Block, Doc } from './ast.ts'
import { findHits } from './matcher.ts'
import { liftSpan } from './plan.ts'
import type { Registry, StepRegistration } from './registry.ts'
import { blockOffset, type Sentence, splitSentences } from './sentences.ts'
import { lineIndex, type Span } from './span.ts'

// One sentence of a document's text blocks, with a way to turn an offset range
// within it into a document span.
export type DocSentence = {
  readonly sentence: Sentence
  readonly spanOf: (start: number, end: number) => Span
}

// Every sentence of every text block (paragraph, list item, blockquote) of the
// candidate examples, in document order — the units the matcher sees,
// regardless of what the planner then makes of them.
export function docSentences(doc: Doc): ReadonlyArray<DocSentence> {
  const lines = lineIndex(doc.source)
  const out: DocSentence[] = []
  for (const example of doc.examples) {
    for (const block of example.body) {
      if (!isTextBlock(block)) continue
      for (const sentence of splitSentences(block.text)) {
        out.push({
          sentence,
          spanOf: (start, end) =>
            liftSpan(lines, block, blockOffset(sentence, start), blockOffset(sentence, end)),
        })
      }
    }
  }
  return out
}

function isTextBlock(block: Block): block is Extract<Block, { readonly text: string }> {
  return block.kind === 'paragraph' || block.kind === 'list_item' || block.kind === 'blockquote'
}

// One place a step matches in a document.
export type Site = {
  readonly span: Span
  readonly stepDef: StepRegistration
}

// Every place a registry's steps match in a document, sentence by sentence, in
// document order — whatever the planner would then make of them (examples,
// ambiguity, consumed sections). Pure. The rename refactor uses it with a
// one-step registry to find the sentences a new expression would capture that
// the old one did not (#120).
export function findSites(doc: Doc, registry: Registry): ReadonlyArray<Site> {
  return docSentences(doc).flatMap(({ sentence, spanOf }) =>
    findHits(sentence.text, registry).map((hit) => ({
      span: spanOf(hit.matchStart, hit.matchEnd),
      stepDef: hit.stepDef,
    })),
  )
}
