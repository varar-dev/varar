import { type CucumberExpression, NodeType } from '@cucumber/cucumber-expressions'

// What the matcher needs from a step expression, derived once when the step is
// registered rather than once per sentence it is tried against.
export type StepScan = {
  // The expression's regexp without its `^…$` anchors, global, so it finds the
  // expression anywhere in a sentence. It is stateful (`lastIndex`), as every
  // global RegExp is: the matcher resets it before each scan and never holds
  // it across a call.
  readonly regexp: RegExp
  // Words every sentence matching this expression must contain as whole words
  // — see `keywordsOf`. Empty when the expression guarantees none.
  readonly keywords: ReadonlyArray<string>
}

// Which steps can possibly match a sentence, answered from the words in it.
// Without this every step's regexp runs against every sentence, and matching a
// project costs sentences × steps; with it, a sentence only pays for the steps
// that share a word with it.
//
// It is an optimisation and nothing else: the candidates it returns are a
// superset of the steps that match, in registration order, so the matcher finds
// exactly the hits it would find by trying them all.
export type StepIndex = {
  // Step positions (indexes into the registry's `steps`), each filed under the
  // one keyword of its expression that fewest other steps share.
  readonly byKeyword: ReadonlyMap<string, ReadonlyArray<number>>
  // Steps whose expression guarantees no word — always candidates.
  readonly unindexed: ReadonlyArray<number>
}

const WORD = /[\p{L}\p{N}_]+/gu

export function stepScan(compiled: CucumberExpression): StepScan {
  // cucumber-expressions anchors its regexp (`^…$`); strip the anchors to scan
  // for the expression inside a longer sentence.
  let source = compiled.regexp.source
  if (source.startsWith('^')) source = source.slice(1)
  if (source.endsWith('$')) source = source.slice(0, -1)
  const flags = compiled.regexp.flags.includes('g')
    ? compiled.regexp.flags
    : `${compiled.regexp.flags}g`
  return { regexp: new RegExp(source, flags), keywords: keywordsOf(compiled) }
}

// The words of an expression's literal text that any matching sentence must
// contain *as whole words*, so that looking a sentence's own words up finds the
// expression.
//
// Only top-level text counts: an optional `(s)` may be absent, an alternation
// `a/b` is one of several. And only a word with literal text on both sides of
// it: the neighbours are then part of every match, so the word is delimited in
// the sentence exactly as it is in the expression. A word at either end of a
// literal run touches a parameter, a group, or the edge of the match, and can
// be glued to more word characters there — `{int}kg` matches inside `5kg`, and
// `log in` matches inside `blog in`. Such an expression is still found, through
// another of its words or by being tried against every sentence.
function keywordsOf(compiled: CucumberExpression): ReadonlyArray<string> {
  const keywords = new Set<string>()
  let run = ''
  const flush = (): void => {
    for (const m of run.matchAll(WORD)) {
      const end = m.index + m[0].length
      if (m.index === 0 || end === run.length) continue
      // A lone surrogate next to the word could pair up with whatever a
      // parameter matches beside it and become part of the word.
      if (isSurrogate(run.charCodeAt(m.index - 1)) || isSurrogate(run.charCodeAt(end))) continue
      keywords.add(m[0])
    }
    run = ''
  }
  for (const node of compiled.ast.nodes ?? []) {
    // `text()` is the literal as it must appear in a sentence (escapes
    // resolved) — the same string the expression's regexp is built from.
    if (node.type === NodeType.text) run += node.text()
    else flush()
  }
  flush()
  return [...keywords]
}

function isSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdfff
}

export function createStepIndex(steps: ReadonlyArray<{ readonly scan: StepScan }>): StepIndex {
  const frequency = new Map<string, number>()
  for (const step of steps) {
    for (const keyword of step.scan.keywords) {
      frequency.set(keyword, (frequency.get(keyword) ?? 0) + 1)
    }
  }
  const byKeyword = new Map<string, number[]>()
  const unindexed: number[] = []
  steps.forEach((step, position) => {
    // File the step under its rarest keyword (the first of them on a tie), so
    // a common word like `the` does not make it a candidate for every sentence.
    let rarest: string | undefined
    for (const keyword of step.scan.keywords) {
      if (rarest === undefined || (frequency.get(keyword) ?? 0) < (frequency.get(rarest) ?? 0)) {
        rarest = keyword
      }
    }
    if (rarest === undefined) {
      unindexed.push(position)
      return
    }
    const filed = byKeyword.get(rarest)
    if (filed) filed.push(position)
    else byKeyword.set(rarest, [position])
  })
  return { byKeyword, unindexed }
}

// Positions of the steps worth trying against `sentence`, in registration
// order — the order the matcher reports hits in, which decides how ties read
// in an ambiguity diagnostic.
export function candidateSteps(
  index: StepIndex,
  steps: ReadonlyArray<{ readonly scan: StepScan }>,
  sentence: string,
): ReadonlyArray<number> {
  const words = new Set(sentence.match(WORD))
  const candidates = [...index.unindexed]
  for (const word of words) {
    for (const position of index.byKeyword.get(word) ?? []) {
      // Filed under one keyword, but a match needs all of them.
      const keywords = steps[position]?.scan.keywords ?? []
      if (keywords.every((keyword) => words.has(keyword))) candidates.push(position)
    }
  }
  return candidates.sort((a, b) => a - b)
}
