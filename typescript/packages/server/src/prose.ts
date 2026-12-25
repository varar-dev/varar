import type { Doc, ExecutionPlan } from '@varar/core'

// What an oath runs and what it only says, section by section (#220). An
// agent that wrote an oath before its steps reads this to account for every
// paragraph: either it is explanation, or it still needs a step.

export type ProseParagraph = {
  // 1-based, where the paragraph starts.
  readonly line: number
  readonly text: string
}

export type SectionProse = {
  // The chain of headings above the section's paragraphs, outer to inner.
  // Empty for paragraphs above the first heading.
  readonly headings: ReadonlyArray<string>
  // How many examples the section plans itself, subsections not counted.
  readonly examples: number
  // Paragraphs that match no step, in document order.
  readonly prose: ReadonlyArray<ProseParagraph>
}

export type OathProse = {
  readonly examples: number
  // Sections that hold at least one paragraph, in document order.
  readonly sections: ReadonlyArray<SectionProse>
}

// Pure. A paragraph is prose when no planned example overlaps it and no
// reference consumes it: a consumed paragraph runs where it is referenced.
export function proseReport(doc: Doc, plan: ExecutionPlan): OathProse {
  const chain = (scopeStack: ReadonlyArray<string>): string => scopeStack.join('\u0000')
  const sections = new Map<
    string,
    { headings: ReadonlyArray<string>; examples: number; prose: ProseParagraph[] }
  >()
  const section = (scopeStack: ReadonlyArray<string>) => {
    const key = chain(scopeStack)
    let found = sections.get(key)
    if (!found) {
      found = { headings: scopeStack, examples: 0, prose: [] }
      sections.set(key, found)
    }
    return found
  }
  const consumed = new Set(plan.consumed.map((s) => `${s.startOffset}:${s.endOffset}`))
  // Candidates first, so sections come out in document order even when an
  // example opens with a reference to a section written further down.
  for (const candidate of doc.examples) {
    const { span } = candidate
    const found = section(candidate.scopeStack)
    if (consumed.has(`${span.startOffset}:${span.endOffset}`)) continue
    const live = plan.examples.some(
      (ex) => ex.span.startOffset < span.endOffset && span.startOffset < ex.span.endOffset,
    )
    if (live) continue
    const [primary] = candidate.body
    const text = primary && 'text' in primary ? primary.text : ''
    found.prose.push({ line: span.startLine, text })
  }
  for (const ex of plan.examples) section(ex.scopeStack).examples++
  return {
    examples: plan.examples.length,
    sections: [...sections.values()],
  }
}
