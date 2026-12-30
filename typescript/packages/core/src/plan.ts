import type { Block, Doc, Fence, SegmentOffset, Table } from './ast.ts'
import type { RowCheck } from './cell-diff.ts'
import { type ComparatorRegistration, findComparator } from './comparator.ts'
import {
  ambiguousAnchor,
  ambiguousMatch,
  DEFAULT_DIAGNOSTIC_LEVELS,
  type Diagnostic,
  type DiagnosticLevels,
  errorFenceWithoutStep,
  exampleWithoutSensor,
  oathWithoutExamples,
  referenceCycle,
  referenceEmpty,
  referenceNotFound,
  tagAttachesToNothing,
  tagCoversNoExample,
  tagMergesIntoExample,
} from './diagnostics.ts'
import { findHits, type Hit, resolveHits } from './matcher.ts'
import { hasScheme, mediaTypeOf } from './media-type.ts'
import {
  joinPosix,
  type OathWorkspace,
  type Reference,
  referenceOf,
  sectionCandidates,
  sectionKey,
  slugify as slugOf,
} from './reference.ts'
import type { ParameterFormat, Registry, StepRegistration } from './registry.ts'
import { blockOffset, collapseSoftBreaks, splitSentences } from './sentences.ts'
import { type LineIndex, lineIndex, type Span, spanAt } from './span.ts'
import { createStepIndex, type StepIndex } from './step-index.ts'

export type ExecutionPlan = {
  readonly doc: Doc
  readonly examples: ReadonlyArray<PlannedExample>
  readonly diagnostics: ReadonlyArray<Diagnostic>
  // The spans of the candidate paragraphs left out because a reference block
  // consumes the section they sit in (ADR 0016) — from this document or
  // another. They run where they are referenced, not here, so drift treats them
  // as neither live nor drifted (#117).
  readonly consumed: ReadonlyArray<Span>
}

export type PlannedExample = {
  // What a report shows (ADR 0017): the innermost heading, `heading › first
  // sentence` when several examples share it, numbered when still equal.
  // Presentation only — never an identity.
  readonly name: string
  // The example's identity: its first paragraph's normalised text (see
  // deriveExampleKey). Stable under heading edits and renumbering.
  readonly key: string
  // Heading texts above this example, outer→inner. The runtime renders this
  // as a stack of `describe(...)` calls around the test.
  readonly scopeStack: ReadonlyArray<string>
  readonly span: Span
  readonly steps: ReadonlyArray<PlannedStep>
  // The example's tags (ADR 0020): those of the paragraphs it is made of, of
  // the sections enclosing it and of the oath — sorted, de-duplicated. Not part
  // of its name or key: adding or removing a tag is never drift.
  readonly tags: ReadonlyArray<string>
  // Present when this example is one row of a header-bound table. It describes
  // the binding paragraph above the table (shared by every row of that table)
  // so editor tooling can highlight the paragraph and its header-cell words
  // instead of the per-row table lines the executor runs against.
  readonly headerBinding?: HeaderBinding
  // Present on each row of a header-bound table: one check per column, used by
  // the executor to compare the step's returned columns against the cells.
  readonly rowChecks?: ReadonlyArray<RowCheck>
  // Set when the example carries an ```error fence: the example is
  // expected to fail. The executor inverts the outcome (a pass becomes a
  // failure). An optional message substring the actual failure must contain.
  readonly expectedOutcome?: 'fail'
  readonly expectedErrorMessage?: string
}

export type HeaderBinding = {
  // The matched-step span in the binding paragraph.
  readonly matchSpan: Span
  // One span per header cell, located where it appears in the paragraph.
  readonly paramSpans: ReadonlyArray<Span>
  // One span per header cell, located in the table's header row, so editor
  // tooling can highlight the cells themselves alongside the paragraph words.
  readonly headerCellSpans: ReadonlyArray<Span>
  readonly stepDef: StepRegistration
}

export type PlannedStep = {
  readonly text: string
  readonly matchSpan: Span
  // Set only when this step was spliced in from another oath by a reference
  // block (ADR 0016): the path of the document its spans belong to. Absent
  // means the example's own document, which is the overwhelming majority.
  readonly docPath?: string
  // Whole matched notation per parameter, incl. delimiters (e.g. quotes) —
  // used for rename and the "actual" side of a mismatch.
  readonly paramSpans: ReadonlyArray<Span>
  // The text those spans cover, sliced at plan time from the document the step
  // was written in. Consumers must use this rather than slicing the running
  // oath's source: a step spliced in by a reference block (ADR 0016) has spans
  // in a DIFFERENT document, and slicing the host source by them yields
  // whatever text happens to sit at those offsets.
  readonly paramTexts: ReadonlyArray<string>
  // The value passed to the handler per parameter (inner capture group), for
  // editor highlighting. Aligned 1:1 with `paramSpans`; equals it when the
  // parameter regexp has no capture group.
  readonly paramInnerSpans: ReadonlyArray<Span>
  readonly stepDef: StepRegistration
  readonly args: ReadonlyArray<unknown>
  // Per-argument display formatters from the matched parameter types,
  // aligned with `args`. Presentation only — see param-diff.ts.
  readonly formats: ReadonlyArray<ParameterFormat | undefined>
  readonly dataTable?: Table
  readonly docString?: {
    readonly content: string
    readonly contentType: string
    readonly span: Span
  }
  // The image block after the step (ADR 0023): the last argument of the
  // handler, and for a sensor its last comparison slot. `mediaType` is absent
  // when the target's extension does not say — the step then fails when it runs.
  readonly image?: PlannedImage
}

export type PlannedImage = {
  readonly target: string
  readonly uri: string
  readonly mediaType?: string
  readonly alt: string
  readonly title?: string
  // The target as written: where a mismatch is anchored.
  readonly span: Span
  // The project's comparator for `mediaType`, resolved here like a step's
  // definition is. Absent when the project registered none for it.
  readonly comparator?: ComparatorRegistration
}

export function plan(
  doc: Doc,
  registry: Registry,
  // Every oath in the project, plus which sections a reference block consumes
  // (ADR 0016). Required, not defaulted: a caller that has not built it would
  // otherwise silently run consumed sections as standalone examples — green,
  // and wrong. Pass emptyWorkspace() to plan a document in isolation.
  workspace: OathWorkspace,
  // The level of each configurable diagnostic: varar.config.json's
  // `diagnostics`. A code left out has its default level.
  levels: DiagnosticLevels = {},
): ExecutionPlan {
  const diagnostics: Diagnostic[] = []
  const ctx = planContext(registry)

  // A section another oath references stops being a standalone example: it runs
  // where it is referenced, not here.
  const consumed = (ex: Doc['examples'][number]): boolean =>
    ex.scopeStack.some((h) => workspace.referenced.has(sectionKey(doc.path, slugOf(h)))) ||
    workspace.referenced.has(sectionKey(doc.path, ''))

  // Phase 1: plan each candidate paragraph independently into a "unit".
  const units = doc.examples
    .map((ex, index) => ({ ex, index }))
    .filter(({ ex }) => !consumed(ex))
    .map(({ ex, index }) => ({ ...planCandidate(ex, doc, ctx, diagnostics), index }))

  // ADR 0020: the candidates a tag comment sits directly above, and that
  // comment's span, to report a tag that ends up tagging nothing or merging
  // into the example before it.
  const taggedBy = new Map<number, Span>()
  for (const c of doc.tagComments) {
    if (c.target === 'nothing') diagnostics.push(tagAttachesToNothing({ span: c.span }))
    if (c.target === 'example' && c.example !== undefined) taggedBy.set(c.example, c.span)
  }

  // Phase 2: group adjacent candidates into examples. A matching candidate
  // starts a new example, unless the candidate before it leaves the example
  // open (ADR 0022): one that ends with a table or doc string, a reference
  // block, or a list item when this one is a list item too. A reference block
  // itself always joins the open example. A heading or `---` between two
  // candidates always starts a new one. A non-matching candidate (prose) is a
  // delimiter: it closes the open example and is dropped. A header-bound table
  // candidate is standalone — it already emits one example per row.
  const examples: PlannedExample[] = []
  let open: MergedExample | undefined
  // What the last candidate of the open example lets join it.
  let carry: Carry = 'none'
  const joins = (unit: { precededByDelimiter: boolean; listItem: boolean }): boolean =>
    open !== undefined &&
    !unit.precededByDelimiter &&
    (carry === 'any' || (carry === 'list' && unit.listItem))
  const flush = () => {
    if (open) examples.push(finishMerged(open, ctx.linesOf(doc)))
    open = undefined
    carry = 'none'
  }
  for (const unit of units) {
    const tagComment = taggedBy.get(unit.index)
    if (unit.kind === 'header-bound') {
      flush()
      examples.push(...unit.rows)
      continue
    }
    if (unit.kind === 'reference') {
      // Splice the referenced section's steps in at this position. The steps
      // join the open example (sharing its state) unless a delimiter separates
      // them, in which case this reference starts a new example — the same
      // grouping rule every other candidate follows.
      const resolved = resolveReference(unit, doc, ctx, workspace, diagnostics, [])
      resolved.forEach((spliced, i) => {
        // Only the reference block itself is subject to the delimiter rule.
        // Everything it splices in belongs to the same sequence, so a section
        // of several paragraphs stays one example rather than fragmenting.
        let current: MergedExample
        if (open && (i > 0 || !unit.precededByDelimiter)) {
          mergeInto(open, spliced, true)
          if (i === 0) {
            // The reference block's own tags join the open example.
            open.tags = union(open.tags, unit.tags)
            if (tagComment) diagnostics.push(tagMergesIntoExample({ span: tagComment }))
          }
          current = open
        } else {
          flush()
          current = startMerged(spliced)
          // An example that OPENS with a reference is keyed by its own first
          // matching paragraph, not by the section it pulls in — otherwise
          // every example under a shared setup carries the same name — and it
          // sits under THIS document's headings, not the section's.
          current.keyFromReference = true
          current.scopeStack = unit.scopeStack
          current.startOffset = unit.span.startOffset
          // A referenced section lends its steps, not its tags.
          current.tags = unit.tags
          open = current
        }
        // A spliced unit's span is in the referenced document; the example's
        // span is in this one. It ends at the reference block until a later
        // paragraph of the example's own extends it.
        current.endOffset = unit.span.endOffset
      })
      // An example goes on after a reference block, whatever it spliced in.
      if (open) carry = 'any'
      continue
    }
    if (!unit.matched) {
      // Prose paragraph — a delimiter. Drop it and end the open example. A tag
      // comment above it tags nothing.
      if (tagComment) diagnostics.push(tagAttachesToNothing({ span: tagComment }))
      flush()
      continue
    }
    if (open && joins(unit)) {
      mergeInto(open, unit)
      if (tagComment) diagnostics.push(tagMergesIntoExample({ span: tagComment }))
    } else {
      flush()
      open = startMerged(unit)
    }
    carry = unit.attached ? 'any' : unit.listItem ? 'list' : 'none'
  }
  flush()

  // A tag comment above a heading tags a section; one that covers no example
  // tags nothing (#220). A section a reference consumes runs where it is
  // referenced, so its candidates still count as covered.
  const starts = [
    ...examples.map((ex) => ex.span.startOffset),
    ...doc.examples.filter(consumed).map((ex) => ex.span.startOffset),
  ]
  for (const c of doc.tagComments) {
    if (c.target !== 'section') continue
    const [from, to] = sectionRange(doc, c.span.endOffset)
    if (!starts.some((offset) => from <= offset && offset < to)) {
      diagnostics.push(tagCoversNoExample({ span: c.span }))
    }
  }

  // A table or fence that doesn't attach to a step is just Markdown content,
  // not a mistake — it produces no diagnostic.

  // An oath in which nothing runs (#220), unless a reference runs its
  // paragraphs elsewhere or an error above already says why.
  if (
    examples.length === 0 &&
    !doc.examples.some(consumed) &&
    !diagnostics.some((d) => d.severity === 'error')
  ) {
    diagnostics.push(oathWithoutExamples({ span: anchorSpan(doc) }))
  }

  diagnostics.push(...examplesWithoutSensor(examples, diagnostics, levels))

  return {
    doc,
    examples: nameExamples(examples),
    diagnostics,
    consumed: doc.examples.filter(consumed).map((ex) => ex.span),
  }
}

// Every example in which each step is a stimulus (#220), at the configured
// level. Not reported for an expected-to-fail example, whose failure is the
// outcome, or while the oath has an error: an ambiguous sentence is not
// planned, and it may be the sensor. A step with no role settles nothing, so
// an example holding one is left alone. The rows of a header-bound table share
// one diagnostic, at their binding paragraph.
function examplesWithoutSensor(
  examples: ReadonlyArray<PlannedExample>,
  diagnostics: ReadonlyArray<Diagnostic>,
  levels: DiagnosticLevels,
): ReadonlyArray<Diagnostic> {
  const level =
    levels['example-without-sensor'] ?? DEFAULT_DIAGNOSTIC_LEVELS['example-without-sensor']
  if (level === 'off' || diagnostics.some((d) => d.severity === 'error')) return []
  const severity = level === 'error' ? 'error' : 'warning'
  const out: Diagnostic[] = []
  const seen = new Set<number>()
  for (const ex of examples) {
    if (ex.expectedOutcome === 'fail') continue
    if (!ex.steps.every((step) => step.stepDef.kind === 'stimulus')) continue
    const span = ex.headerBinding?.matchSpan ?? ex.span
    if (seen.has(span.startOffset)) continue
    seen.add(span.startOffset)
    out.push(exampleWithoutSensor({ span, severity }))
  }
  return out
}

// The offsets a section spans: from the first heading at or after `offset` to
// the next heading of the same or a higher level, or the end of the document.
function sectionRange(doc: Doc, offset: number): readonly [number, number] {
  const at = doc.headings.findIndex((h) => h.span.startOffset >= offset)
  const heading = doc.headings[at]
  if (!heading) return [offset, offset]
  const next = doc.headings.slice(at + 1).find((h) => h.level <= heading.level)
  return [heading.span.startOffset, next ? next.span.startOffset : Infinity]
}

// Where a diagnostic about the whole oath points: its first heading, else its
// first paragraph, else the start of the file.
function anchorSpan(doc: Doc): Span {
  return (
    doc.headings[0]?.span ??
    doc.examples[0]?.span ?? {
      startOffset: 0,
      endOffset: 0,
      startLine: 1,
      startCol: 1,
      endLine: 1,
      endCol: 1,
    }
  )
}

// ADR 0017 §1. Name every example of one oath, in document order. A
// header-bound row keeps its cell name. Any other example is named by its
// innermost heading when it is the only example under that heading chain, by
// `heading › first sentence` when it shares the chain, and by its first
// sentence when no heading encloses it. Names still equal after that get
// ` (2)`, ` (3)` … in document order.
function nameExamples(examples: ReadonlyArray<PlannedExample>): ReadonlyArray<PlannedExample> {
  const chainOf = (ex: PlannedExample): string => ex.scopeStack.join('\u0000')
  const sharing = new Map<string, number>()
  for (const ex of examples) {
    if (ex.headerBinding) continue
    sharing.set(chainOf(ex), (sharing.get(chainOf(ex)) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  return examples.map((ex) => {
    const base = ex.headerBinding ? ex.name : baseName(ex, sharing.get(chainOf(ex)) ?? 0)
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...ex, name: n === 1 ? base : `${base} (${n})` }
  })
}

function baseName(ex: PlannedExample, sharingChain: number): string {
  const heading = ex.scopeStack[ex.scopeStack.length - 1]
  if (heading === undefined) return firstSentence(ex.key)
  return sharingChain > 1 ? `${heading} › ${firstSentence(ex.key)}` : heading
}

// The first sentence of an example's key, split as steps are, without its
// terminator.
function firstSentence(key: string): string {
  const first = splitSentences(key)[0]?.text ?? key
  return first.replace(/[.!?]$/, '')
}

// What one `plan` call derives once and every candidate then shares: the index
// that narrows which steps a sentence is tried against, and a line index per
// document spans are taken from — the planned one, plus any a reference block
// reaches into. Deriving either per sentence or per span is what made planning
// cost sentences × steps and spans × document length.
type PlanContext = {
  readonly registry: Registry
  readonly stepIndex: StepIndex
  readonly linesOf: (doc: Doc) => LineIndex
}

function planContext(registry: Registry): PlanContext {
  const lines = new Map<Doc, LineIndex>()
  return {
    registry,
    stepIndex: createStepIndex(registry.steps),
    linesOf: (doc) => {
      const known = lines.get(doc)
      if (known) return known
      const built = lineIndex(doc.source)
      lines.set(doc, built)
      return built
    },
  }
}

// Resolve one reference block into the step-bearing units of the section it
// names, recursively: a referenced section may itself contain reference blocks,
// to any depth (ADR 0016 leaves depth to the author's judgement). `chain`
// carries the sections currently being resolved so a repeat is reported as a
// cycle instead of recursing forever.
function resolveReference(
  unit: Extract<CandidateUnit, { kind: 'reference' }>,
  from: Doc,
  ctx: PlanContext,
  workspace: OathWorkspace,
  diagnostics: Diagnostic[],
  chain: ReadonlyArray<string>,
): ReadonlyArray<Extract<CandidateUnit, { kind: 'steps' }>> {
  const { reference } = unit
  const key = sectionKey(reference.path, reference.slug)
  if (chain.includes(key)) {
    diagnostics.push(referenceCycle({ chain: [...chain, key], span: unit.span }))
    return []
  }
  // A same-file reference resolves against the document being planned, which is
  // not necessarily in the workspace (a caller may plan a document in isolation).
  const target = reference.path === from.path ? from : workspace.docs.get(reference.path)
  if (!target) {
    diagnostics.push(
      referenceNotFound({ text: reference.text, path: reference.path, span: unit.span }),
    )
    return []
  }
  // The anchor must name exactly one heading. Two headings that slug
  // identically (`## Setup` twice — GitHub's `#setup` and `#setup-1`) are
  // indistinguishable to the scope-stack rule below, which would splice both
  // sections in; that is an error, not a guess. A whole-file reference names
  // no heading, so it cannot be ambiguous.
  if (reference.slug !== '') {
    const named = target.headings.filter((h) => slugOf(h.text) === reference.slug)
    if (named.length > 1) {
      diagnostics.push(
        ambiguousAnchor({
          text: reference.text,
          path: reference.path,
          slug: reference.slug,
          headingLines: named.map((h) => h.span.startLine),
          span: unit.span,
        }),
      )
      return []
    }
  }
  const out: Array<Extract<CandidateUnit, { kind: 'steps' }>> = []
  for (const candidate of sectionCandidates(target, reference.slug)) {
    const planned = planCandidate(candidate, target, ctx, diagnostics)
    if (planned.kind === 'reference') {
      out.push(...resolveReference(planned, target, ctx, workspace, diagnostics, [...chain, key]))
      continue
    }
    // A header-bound table produces one example per row, which a spliced step
    // list cannot express; an `error` fence declares an outcome for an example,
    // not for a reusable fragment. Both are left out, and the section reads as
    // empty if that is all it held.
    if (planned.kind !== 'steps' || !planned.matched) continue
    out.push(tagWithDoc(planned, target.path, from.path))
  }
  if (out.length === 0) {
    diagnostics.push(
      referenceEmpty({
        text: reference.text,
        path: reference.path,
        slug: reference.slug,
        span: unit.span,
      }),
    )
  }
  return out
}

// Carry the source document's identity on every spliced step, so a failure in
// a referenced section reports spans against the file they were written in
// rather than the file being run.
function tagWithDoc(
  unit: Extract<CandidateUnit, { kind: 'steps' }>,
  docPath: string,
  hostPath: string,
): Extract<CandidateUnit, { kind: 'steps' }> {
  if (docPath === hostPath) return unit
  return { ...unit, steps: unit.steps.map((step) => ({ ...step, docPath })) }
}

// A step-bearing candidate accumulating into one example while adjacent matching
// candidates keep merging in.
type MergedExample = {
  key: string
  // True while the key came from a spliced (referenced) paragraph and is
  // waiting to be replaced by the example's own first matching paragraph.
  keyFromReference?: boolean
  scopeStack: ReadonlyArray<string>
  startOffset: number
  endOffset: number
  steps: PlannedStep[]
  tags: ReadonlyArray<string>
  expectedOutcome?: 'fail'
  expectedErrorMessage?: string
}

// What may join the open example after its last candidate (ADR 0022): any
// matching candidate, only a list item, or nothing.
type Carry = 'any' | 'list' | 'none'

// One candidate paragraph, planned in isolation.
type CandidateUnit =
  | { readonly kind: 'header-bound'; readonly rows: ReadonlyArray<PlannedExample> }
  | {
      // A reference block: its whole text is a link to an oath section, whose
      // steps are spliced in here (ADR 0016). Never prose, so it does not close
      // the open example.
      readonly kind: 'reference'
      readonly reference: Reference
      readonly precededByDelimiter: boolean
      // The referring document's own heading chain and the block's own span:
      // an example this reference opens belongs here, not to the section.
      readonly scopeStack: ReadonlyArray<string>
      readonly span: Span
      readonly tags: ReadonlyArray<string>
    }
  | {
      readonly kind: 'steps'
      readonly matched: boolean
      readonly precededByDelimiter: boolean
      // The candidate is a list item: the next item of the list joins it.
      readonly listItem: boolean
      // A table or doc string follows the candidate's text: the next matching
      // candidate joins it.
      readonly attached: boolean
      readonly key: string
      readonly scopeStack: ReadonlyArray<string>
      readonly span: Span
      readonly steps: ReadonlyArray<PlannedStep>
      readonly tags: ReadonlyArray<string>
      readonly expectedOutcome?: 'fail'
      readonly expectedErrorMessage?: string
    }

function union(a: ReadonlyArray<string>, b: ReadonlyArray<string>): ReadonlyArray<string> {
  return [...new Set([...a, ...b])].sort()
}

function startMerged(unit: Extract<CandidateUnit, { kind: 'steps' }>): MergedExample {
  return {
    key: unit.key,
    scopeStack: unit.scopeStack,
    startOffset: unit.span.startOffset,
    endOffset: unit.span.endOffset,
    steps: [...unit.steps],
    tags: unit.tags,
    ...(unit.expectedOutcome ? { expectedOutcome: unit.expectedOutcome } : {}),
    ...(unit.expectedErrorMessage ? { expectedErrorMessage: unit.expectedErrorMessage } : {}),
  }
}

function mergeInto(
  open: MergedExample,
  unit: Extract<CandidateUnit, { kind: 'steps' }>,
  fromReference = false,
): void {
  if (open.keyFromReference && !fromReference) {
    open.key = unit.key
    open.scopeStack = unit.scopeStack
    open.keyFromReference = false
  }
  open.endOffset = unit.span.endOffset
  open.steps.push(...unit.steps)
  // A spliced paragraph's tags belong to the section it was written in.
  if (!fromReference) open.tags = union(open.tags, unit.tags)
  // Any error fence in a merged part marks the whole example expected-to-fail;
  // keep the first message we see.
  if (unit.expectedOutcome === 'fail') {
    open.expectedOutcome = 'fail'
    if (open.expectedErrorMessage === undefined && unit.expectedErrorMessage !== undefined) {
      open.expectedErrorMessage = unit.expectedErrorMessage
    }
  }
}

function finishMerged(open: MergedExample, lines: LineIndex): PlannedExample {
  const span = spanAt(lines, open.startOffset, open.endOffset)
  return {
    // Named once the whole oath is planned (nameExamples).
    name: open.key,
    key: open.key,
    scopeStack: open.scopeStack,
    span,
    steps: open.steps,
    tags: open.tags,
    ...(open.expectedOutcome ? { expectedOutcome: open.expectedOutcome } : {}),
    ...(open.expectedErrorMessage ? { expectedErrorMessage: open.expectedErrorMessage } : {}),
  }
}

// Plan a single candidate paragraph (plus its attached tables/fences) in
// isolation. Emits ambiguity / error-fence diagnostics into `diagnostics`.
function planCandidate(
  ex: Doc['examples'][number],
  doc: Doc,
  ctx: PlanContext,
  diagnostics: Diagnostic[],
): CandidateUnit {
  const lines = ctx.linesOf(doc)
  // A block whose whole text is a link to an oath section is a reference, not
  // content: it is never matched against step definitions, and never prose.
  const primary = ex.body[0]
  if (primary && 'text' in primary) {
    const reference = referenceOf(primary.text, doc.path)
    if (reference) {
      return {
        kind: 'reference',
        reference,
        precededByDelimiter: ex.precededByDelimiter,
        scopeStack: ex.scopeStack,
        span: ex.span,
        tags: ex.tags,
      }
    }
  }
  let hadAmbiguous = false

  // Pass 1: plan each text-bearing block and collect steps per body index.
  const stepsByBlock = new Map<number, PlannedStep[]>()
  ex.body.forEach((block, idx) => {
    if (block.kind !== 'paragraph' && block.kind !== 'list_item' && block.kind !== 'blockquote')
      return
    const result = planBlock(block.text, ctx)
    for (const collision of result.ambiguities) {
      const span = liftSpan(lines, block, collision.matchStart, collision.matchEnd)
      diagnostics.push(
        ambiguousMatch({
          text: collapseSoftBreaks(block.text.slice(collision.matchStart, collision.matchEnd)),
          span,
          candidates: collision.candidates.map((c) => ({
            expression: c.expression,
            sourceFile: c.stepDef.expressionSourceFile,
            sourceLine: c.stepDef.expressionSourceLine,
          })),
        }),
      )
      hadAmbiguous = true
    }
    if (!hadAmbiguous && result.steps.length > 0) {
      const blockSteps: PlannedStep[] = result.steps.map((hit) => ({
        text: collapseSoftBreaks(block.text.slice(hit.matchStart, hit.matchEnd)),
        matchSpan: liftSpan(lines, block, hit.matchStart, hit.matchEnd),
        paramSpans: hit.paramSpans.map((p) => liftSpan(lines, block, p.start, p.end)),
        paramTexts: hit.paramSpans.map((p) => collapseSoftBreaks(block.text.slice(p.start, p.end))),
        paramInnerSpans: hit.paramInnerSpans.map((p) => liftSpan(lines, block, p.start, p.end)),
        stepDef: hit.stepDef,
        args: hit.args,
        formats: hit.formats,
      }))
      stepsByBlock.set(idx, blockSteps)
    }
  })

  // Header-bound table: a table whose every header cell is named (whole word,
  // case-sensitive) in the matched paragraph above it iterates row by row. The
  // matched step runs once per data row, receiving the row as an object keyed by
  // header cell, and each row becomes its own example.
  const bound = !hadAmbiguous ? detectHeaderBound(ex, stepsByBlock, lines) : null
  if (bound) {
    const headerBinding: HeaderBinding = {
      matchSpan: bound.step.matchSpan,
      paramSpans: bound.headerSpans,
      headerCellSpans: bound.table.header.cellSpans,
      stepDef: bound.step.stepDef,
    }
    const rows = bound.table.rows.map((row): PlannedExample => {
      const rowObject: Record<string, string> = {}
      bound.table.header.cells.forEach((cell, i) => {
        rowObject[cell] = row.cells[i] ?? ''
      })
      const rowStep: PlannedStep = {
        ...bound.step,
        matchSpan: row.span,
        args: [...bound.step.args, rowObject],
      }
      const rowChecks: ReadonlyArray<RowCheck> = bound.table.header.cells.map((column, i) => ({
        column,
        value: row.cells[i] ?? '',
        span: row.cellSpans[i] ?? row.span,
      }))
      const cells = row.cells.join(' / ')
      return {
        name: cells,
        key: cells,
        // Nest the rows under the binding paragraph as an extra describe scope.
        scopeStack: [...ex.scopeStack, bound.step.text],
        span: row.span,
        steps: [rowStep],
        // Every row carries its binding paragraph's tags.
        tags: ex.tags,
        headerBinding,
        rowChecks,
      }
    })
    return { kind: 'header-bound', rows }
  }

  // An ```error fence anywhere in this candidate marks it expected-to-fail and
  // is consumed here (never attached to a step as a doc string).
  const errorFence = ex.body.find((b): b is Fence => b.kind === 'fence' && b.info === 'error')

  // Pass 2: look for table/fence/image immediately after a step-bearing block.
  const attachments = new Map<
    number,
    {
      dataTable?: Table
      docString?: { readonly content: string; readonly contentType: string; readonly span: Span }
      image?: PlannedImage
    }
  >()
  for (let idx = 1; idx < ex.body.length; idx++) {
    const here = ex.body[idx]
    if (!here) continue
    if (here.kind === 'table' && stepsByBlock.has(idx - 1)) {
      attachments.set(idx - 1, { ...(attachments.get(idx - 1) ?? {}), dataTable: here })
    } else if (here.kind === 'fence' && here.info !== 'error' && stepsByBlock.has(idx - 1)) {
      const fence = here as Fence
      attachments.set(idx - 1, {
        ...(attachments.get(idx - 1) ?? {}),
        docString: { content: fence.body, contentType: fence.info, span: fence.bodySpan },
      })
    } else if (here.kind === 'image' && stepsByBlock.has(idx - 1)) {
      const mediaType = mediaTypeOf(here.target)
      const comparator =
        mediaType === undefined ? undefined : findComparator(ctx.registry.comparators, mediaType)
      attachments.set(idx - 1, {
        ...(attachments.get(idx - 1) ?? {}),
        image: {
          target: here.target,
          uri: imageUri(here.target, doc.path),
          ...(mediaType !== undefined ? { mediaType } : {}),
          alt: here.alt,
          ...(here.title !== undefined ? { title: here.title } : {}),
          span: here.targetSpan,
          ...(comparator ? { comparator } : {}),
        },
      })
    }
  }

  // Pass 3: rebuild final step list, applying attachments to the last step of each block.
  const finalSteps: PlannedStep[] = []
  ex.body.forEach((_b, idx) => {
    const stepsAtIdx = stepsByBlock.get(idx) ?? []
    const attachAt = attachments.get(idx)
    for (let s = 0; s < stepsAtIdx.length; s++) {
      const step = stepsAtIdx[s]
      if (!step) continue
      if (s === stepsAtIdx.length - 1 && attachAt) {
        finalSteps.push({ ...step, ...attachAt })
      } else {
        finalSteps.push(step)
      }
    }
  })

  const runnableSteps = hadAmbiguous ? [] : finalSteps

  // An `error` fence declares the candidate expected-to-fail, but here there's
  // no runnable step to produce that failure (nothing matched, or the match was
  // ambiguous). That's an author mistake, not silent Markdown — flag it.
  if (errorFence && runnableSteps.length === 0) {
    diagnostics.push(errorFenceWithoutStep({ span: errorFence.span }))
  }

  return {
    kind: 'steps',
    matched: runnableSteps.length > 0,
    precededByDelimiter: ex.precededByDelimiter,
    listItem: ex.body[0]?.kind === 'list_item',
    attached: ex.body.length > 1,
    key: deriveExampleKey(ex.body),
    scopeStack: ex.scopeStack,
    span: ex.span,
    steps: runnableSteps,
    tags: ex.tags,
    ...(errorFence
      ? {
          expectedOutcome: 'fail' as const,
          ...(errorFence.body.trim().length > 0
            ? { expectedErrorMessage: errorFence.body.trim() }
            : {}),
        }
      : {}),
  }
}

// Where an image block's target is (ADR 0023): itself when it has a scheme,
// else a path from the workspace root — resolved against the oath's directory,
// or, with a leading `/`, taken from the root as GitHub renders it.
function imageUri(target: string, oathPath: string): string {
  if (hasScheme(target)) return target
  if (target.startsWith('/')) return joinPosix('', target)
  const slash = oathPath.lastIndexOf('/')
  return joinPosix(slash === -1 ? '' : oathPath.slice(0, slash), target)
}

type BlockPlan = {
  readonly steps: ReadonlyArray<Hit>
  readonly ambiguities: ReadonlyArray<{
    readonly matchStart: number
    readonly matchEnd: number
    readonly candidates: ReadonlyArray<Hit>
  }>
}

// Find the first table in this example whose every header cell appears as a
// whole word (case-sensitive) in the step-bearing block immediately above it.
// Returns that table together with the step it binds to (the block's last
// matched step — the one a trailing table would otherwise attach to).
function detectHeaderBound(
  ex: { body: ReadonlyArray<Block> },
  stepsByBlock: ReadonlyMap<number, PlannedStep[]>,
  lines: LineIndex,
): { table: Table; step: PlannedStep; headerSpans: ReadonlyArray<Span> } | null {
  for (let idx = 1; idx < ex.body.length; idx++) {
    const here = ex.body[idx]
    if (here?.kind !== 'table') continue
    const above = ex.body[idx - 1]
    if (
      !above ||
      (above.kind !== 'paragraph' && above.kind !== 'list_item' && above.kind !== 'blockquote')
    )
      continue
    const steps = stepsByBlock.get(idx - 1)
    if (!steps || steps.length === 0) continue
    const offsets = here.header.cells.map((cell) => wordOffset(above.text, cell))
    if (offsets.some((o) => o < 0)) continue
    const headerSpans = here.header.cells.map((cell, i) =>
      liftSpan(lines, above, offsets[i] as number, (offsets[i] as number) + cell.length),
    )
    return { table: here, step: steps[steps.length - 1] as PlannedStep, headerSpans }
  }
  return null
}

// Offset of `word` in `haystack` as a whole word (case-sensitive), or -1.
function wordOffset(haystack: string, word: string): number {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'u').exec(haystack)
  return m ? m.index : -1
}

function planBlock(text: string, ctx: PlanContext): BlockPlan {
  const allSteps: Hit[] = []
  const allAmbiguities: {
    matchStart: number
    matchEnd: number
    candidates: ReadonlyArray<Hit>
  }[] = []
  for (const sentence of splitSentences(text)) {
    const hits = findHits(sentence.text, ctx.registry, ctx.stepIndex)
    const adjusted = hits.map((h) => ({
      ...h,
      matchStart: blockOffset(sentence, h.matchStart),
      matchEnd: blockOffset(sentence, h.matchEnd),
      paramSpans: h.paramSpans.map((p) => ({
        start: blockOffset(sentence, p.start),
        end: blockOffset(sentence, p.end),
      })),
      paramInnerSpans: h.paramInnerSpans.map((p) => ({
        start: blockOffset(sentence, p.start),
        end: blockOffset(sentence, p.end),
      })),
    }))
    const resolved = resolveHits(adjusted)
    if (resolved.kind === 'ambiguous') {
      for (const c of resolved.collisions) allAmbiguities.push({ ...c })
    } else if (resolved.steps.length > 0) {
      allSteps.push(...resolved.steps)
    }
    // No keyword-led "missing step" detection — by design. Step-def
    // generation is selection-driven only, never inferred from sentence shape.
  }
  return { steps: allSteps, ambiguities: allAmbiguities }
}

export function deriveExampleKey(body: ReadonlyArray<Block>): string {
  const primary = body.find(
    (b) => b.kind === 'paragraph' || b.kind === 'list_item' || b.kind === 'blockquote',
  )
  if (
    !primary ||
    (primary.kind !== 'paragraph' && primary.kind !== 'list_item' && primary.kind !== 'blockquote')
  ) {
    return ''
  }
  // The entire paragraph is the key — an example is often a paragraph where
  // only some sentences match steps, and the narration around them is part of
  // what identifies it. Hard line breaks inside the paragraph collapse to
  // single spaces (a key must be one line: varar.lock stores one per line),
  // and a single trailing . ! ? is stripped; embedded terminators (e.g. inside
  // `i.e.` or a quoted string) are left alone.
  return primary.text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]$/, '')
}

export function liftSpan(
  lines: LineIndex,
  block: Block,
  blockStart: number,
  blockEnd: number,
): Span {
  if (block.kind !== 'paragraph' && block.kind !== 'list_item' && block.kind !== 'blockquote') {
    return block.span
  }
  return liftFromSegmentMap(lines, block.segmentMap, blockStart, blockEnd)
}

function liftFromSegmentMap(
  lines: LineIndex,
  segmentMap: ReadonlyArray<SegmentOffset>,
  blockStart: number,
  blockEnd: number,
): Span {
  const start = liftSegmentOffset(segmentMap, blockStart)
  const end = liftSegmentOffset(segmentMap, blockEnd)
  return spanAt(lines, start, end)
}

function liftSegmentOffset(segmentMap: ReadonlyArray<SegmentOffset>, textOffset: number): number {
  let best = segmentMap[0]
  for (const entry of segmentMap) {
    if (entry.textOffset <= textOffset) best = entry
  }
  if (!best) throw new Error('empty segmentMap')
  return best.sourceOffset + (textOffset - best.textOffset)
}
