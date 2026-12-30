import { type CucumberExpression, type Node, NodeType } from '@cucumber/cucumber-expressions'
import type { Doc, Fence, Heading, Image, Table, TagComment } from './ast.ts'
import { cellExtras, isCellMismatchError, ReturnShapeError } from './cell-diff.ts'
import { ComparatorError } from './comparator.ts'
import type { DiagnosticCode, DiagnosticLevels, Severity } from './diagnostics.ts'
import {
  collectExamples,
  type ExecutePorts,
  isUnexpectedPassError,
  type StepObservation,
} from './execute.ts'
import { failureAnchor } from './failure-anchor.ts'
import { plan as buildPlan, type ExecutionPlan, type PlannedImage } from './plan.ts'
import { emptyWorkspace, type OathWorkspace } from './reference.ts'
import type { Registry } from './registry.ts'
import { messageOf, readReleaseFailures } from './release.ts'
import type { Span } from './span.ts'

// ---- Artifact types (the serialized contract) -----------------------------

export type DocArtifact = {
  readonly path: string
  readonly examples: Doc['examples']
  readonly orphanAttachments: ReadonlyArray<Table | Fence | Image>
  // The outline (ADR 0016). Pinned so a port whose structurer drops or
  // misreads a heading goes red before its reference resolution does.
  readonly headings: ReadonlyArray<Heading>
  readonly tagComments: ReadonlyArray<TagComment>
}

export type RegistryArtifact = {
  readonly steps: ReadonlyArray<{
    readonly expression: string
    readonly parameterTypeNames: ReadonlyArray<string>
  }>
  // Custom parameter types (name + source regexp). Empty until a bundle uses
  // defineParameterType — see the plan's deferred list.
  readonly parameterTypes: ReadonlyArray<{ readonly name: string; readonly regexp: string }>
  // The media types a comparator is registered for (ADR 0023), sorted. Absent
  // when the bundle registers none, which is every bundle but the image ones.
  readonly comparators?: ReadonlyArray<string>
}

export type PlanArtifact = {
  readonly examples: ReadonlyArray<{
    readonly name: string
    readonly key: string
    readonly scopeStack: ReadonlyArray<string>
    readonly span: Span
    readonly tags: ReadonlyArray<string>
    readonly expectedOutcome: 'pass' | 'fail'
    readonly expectedErrorMessage?: string
    readonly steps: ReadonlyArray<{
      readonly text: string
      readonly matchSpan: Span
      readonly paramSpans: ReadonlyArray<Span>
      readonly matchedExpression: string
      readonly args: ReadonlyArray<{
        readonly value: string
        readonly parameterType: string | null
      }>
      readonly dataTable?: Table
      readonly docString?: {
        readonly content: string
        readonly contentType: string
        readonly span: Span
      }
      // The image block after the step (ADR 0023), without the comparator the
      // plan resolved for it: that is the project's code, not the document's.
      readonly image?: Omit<PlannedImage, 'comparator'>
    }>
  }>
  readonly diagnostics: ReadonlyArray<{
    readonly code: DiagnosticCode
    readonly severity: Severity
    readonly span: Span
  }>
}

// `message` is present on every core-generated kind and absent on `thrown`; see
// toFailureArtifact for why.
export type FailureArtifact =
  | {
      readonly kind: 'cell-mismatch'
      readonly line: number
      readonly anchor: Span
      readonly message: string
      readonly cells: ReadonlyArray<{
        readonly label: string
        readonly expected: string
        readonly actual: string
        readonly span: Span
        // As in the run result (ADR 0023): the media type when `actual` is the
        // path of a file, and how the two sides differ.
        readonly mediaType?: string
        readonly difference?: {
          readonly summary: string
          readonly path?: string
          readonly mediaType?: string
        }
      }>
    }
  // The project's comparator wiring is wrong (ADR 0023): none registered, an
  // image that is not a file in the project, an answer that is no answer. The
  // words are Varar's own, so they are pinned.
  | {
      readonly kind: 'comparator'
      readonly line: number
      readonly anchor: Span
      readonly message: string
    }
  | {
      readonly kind: 'return-shape'
      readonly line: number
      readonly anchor: Span
      readonly message: string
    }
  | { readonly kind: 'thrown'; readonly line: number; readonly anchor: Span }
  | {
      readonly kind: 'unexpected-pass'
      readonly line: number
      readonly anchor: Span
      readonly message: string
    }

export type StepTrace = {
  readonly exampleName: string
  readonly ordinal: number
  readonly stepText: string
  readonly matchedExpression: string
  readonly contextKey: { readonly exampleName: string; readonly stepFile: string }
  readonly outcome: 'pass' | 'fail' | 'skipped'
  readonly failure?: FailureArtifact
}

// An error raised while releasing an example's state (ADR 0021). It has no
// step, so its `line` is the example's first line. Unlike a step's `thrown`,
// its message IS pinned: the bundle's step files throw the same text in every
// port, and the message is how the trace tells which release failed.
export type ReleaseFailureArtifact = {
  readonly kind: 'thrown'
  readonly line: number
  readonly message: string
}

export type TraceArtifact = {
  readonly examples: ReadonlyArray<{
    readonly name: string
    readonly outcome: 'pass' | 'fail'
    readonly steps: ReadonlyArray<StepTrace>
    // Absent when releasing the example's state raised nothing.
    readonly releaseFailures?: ReadonlyArray<ReleaseFailureArtifact>
  }>
}

export type BundleArtifacts = {
  readonly doc: DocArtifact
  readonly registry: RegistryArtifact
  readonly plan: PlanArtifact
  readonly trace: TraceArtifact
}

// ---- Canonical serialization ----------------------------------------------

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key])
    }
    return out
  }
  return value
}

// Deterministic JSON: recursively key-sorted, 2-space indent, LF endings,
// trailing newline. The wire format every implementation must reproduce.
export function canonicalStringify(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`
}

function imageArtifact(image: PlannedImage): Omit<PlannedImage, 'comparator'> {
  const { comparator: _comparator, ...rest } = image
  return rest
}

// `path/to/foo.steps.ts` -> `foo.steps` ; `s.ts` -> `s`. Normalizes step-def
// file references so TS and Python fixtures serialize identically. Internal
// (not exported) — used only within this module.
function fileStem(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? path
  return base.replace(/\.[^.]+$/, '')
}

// Parameter-type names in source order, read from the compiled expression's
// AST (authoritative). A naive `{...}` regex miscounts on escaped braces
// (`\{`/`\}`), which are literal text, not parameters. Cucumber rejects
// parameters inside optionals/alternation, so they only appear at the top
// level, but we recurse defensively. Internal — used only within this module.
function parameterTypeNames(compiled: CucumberExpression): ReadonlyArray<string> {
  const names: string[] = []
  const visit = (node: Node): void => {
    if (node.type === NodeType.parameter) {
      names.push(node.text())
      return
    }
    for (const child of node.nodes ?? []) visit(child)
  }
  visit(compiled.ast)
  return names
}

export function toDocArtifact(doc: Doc): DocArtifact {
  return {
    path: doc.path,
    examples: doc.examples,
    orphanAttachments: doc.orphanAttachments,
    headings: doc.headings,
    // The tag comments and what each tags (ADR 0020). Pinned so a port that
    // parses comments but attaches tags differently goes red.
    tagComments: doc.tagComments,
  }
}

export function toRegistryArtifact(
  registry: Registry,
  parameterTypes: ReadonlyArray<{ name: string; regexp: string }> = [],
): RegistryArtifact {
  return {
    steps: registry.steps.map((s) => ({
      expression: s.expression,
      parameterTypeNames: parameterTypeNames(s.compiled),
    })),
    parameterTypes: parameterTypes.map((p) => ({ name: p.name, regexp: p.regexp })),
    ...(registry.comparators.length > 0
      ? { comparators: registry.comparators.map((c) => c.mediaType).sort() }
      : {}),
  }
}

export function toPlanArtifact(plan: ExecutionPlan): PlanArtifact {
  return {
    examples: plan.examples.map((ex) => ({
      name: ex.name,
      key: ex.key,
      scopeStack: ex.scopeStack,
      span: ex.span,
      tags: ex.tags,
      expectedOutcome: ex.expectedOutcome ?? 'pass',
      ...(ex.expectedErrorMessage ? { expectedErrorMessage: ex.expectedErrorMessage } : {}),
      steps: ex.steps.map((step) => {
        const stepNames = parameterTypeNames(step.stepDef.compiled)
        return {
          text: step.text,
          matchSpan: step.matchSpan,
          paramSpans: step.paramSpans,
          matchedExpression: step.stepDef.expression,
          args: step.paramTexts.map((value, i) => ({
            value,
            parameterType: stepNames[i] ?? null,
          })),
          // Present only on a step a reference block spliced in from another
          // oath (ADR 0016): the document its spans belong to. Pinned so a port
          // that resolves references but loses the identity goes red.
          ...(step.docPath ? { docPath: step.docPath } : {}),
          ...(step.dataTable ? { dataTable: step.dataTable } : {}),
          ...(step.docString ? { docString: step.docString } : {}),
          ...(step.image ? { image: imageArtifact(step.image) } : {}),
        }
      }),
    })),
    diagnostics: plan.diagnostics.map((d) => ({
      code: d.code,
      severity: d.severity,
      span: d.span,
    })),
  }
}

// `line` is the failing step's own 1-based line in the `.md`
// (`matchSpan.startLine`) and `anchor` is where the failure points — the
// failureAnchor rule (first failing cell span / doc string body / the step's
// match span). Both are deterministic, language-agnostic source positions, not
// values scraped from a JS stack trace, so every port reproduces them; pinning
// `anchor` in the goldens is what keeps each port's editor-facing failure
// location (stack augmentation) from drifting.
export function toFailureArtifact(error: unknown, matchSpan: Span): FailureArtifact {
  const line = matchSpan.startLine
  const anchor = failureAnchor(error, matchSpan)
  // `message` is projected for the kinds the CORE generates, so the corpus pins
  // their wording across ports — an `error` fence matches by substring, so a port
  // that words or quotes a message differently fails an oath its siblings pass.
  // `thrown` is deliberately excluded: those messages come from user handlers and
  // from language runtimes, which differ legitimately (dividing by zero reads
  // "division by zero" in Python, "/ by zero" in Java, "runtime error: integer
  // divide by zero" in Go).
  if (isCellMismatchError(error)) {
    return {
      kind: 'cell-mismatch',
      line,
      anchor,
      message: error.message,
      cells: error.cells.map((c) => ({
        label: c.label,
        expected: c.expected.text,
        actual: c.actual.text,
        span: c.span,
        ...cellExtras(c),
      })),
    }
  }
  if (error instanceof ComparatorError)
    return { kind: 'comparator', line, anchor, message: error.message }
  if (error instanceof ReturnShapeError)
    return { kind: 'return-shape', line, anchor, message: error.message }
  if (isUnexpectedPassError(error))
    return { kind: 'unexpected-pass', line, anchor, message: error.message }
  return { kind: 'thrown', line, anchor }
}

export async function runConformance(
  doc: Doc,
  registry: Registry,
  // Creates each example's state, and releases what it acquired (ADR 0021).
  contexts: Pick<ExecutePorts, 'createContext' | 'releaseContext'>,
  parameterTypes: ReadonlyArray<{ name: string; regexp: string }> = [],
  // The other oaths in the bundle, for a bundle whose oath references them
  // (ADR 0016). A single-document bundle passes nothing.
  workspace: OathWorkspace = emptyWorkspace(),
  // The bundle's `diagnostics.json`, when it has one: the level of each
  // configurable diagnostic, as varar.config.json's `diagnostics` gives it.
  levels: DiagnosticLevels = {},
): Promise<BundleArtifacts> {
  const execution = buildPlan(doc, registry, workspace, levels)

  const observed = new Map<number, StepObservation[]>()
  const queue = collectExamples(execution, {
    reporter: { diagnostic: () => {} }, // diagnostics are captured in the plan artifact
    ...contexts,
    observer: {
      step: (o) => {
        const list = observed.get(o.exampleIndex) ?? []
        list.push(o)
        observed.set(o.exampleIndex, list)
      },
    },
  })

  const traceExamples: TraceArtifact['examples'][number][] = []
  for (let k = 0; k < queue.length; k++) {
    const { name, run } = queue[k] as { name: string; run: () => void | Promise<void> }
    let outcome: 'pass' | 'fail' = 'pass'
    let released: ReadonlyArray<unknown> = []
    try {
      await run()
    } catch (err) {
      outcome = 'fail'
      released = readReleaseFailures(err)
    }
    const planned = execution.examples[k]
    const obs = observed.get(k) ?? []
    const steps: StepTrace[] = (planned?.steps ?? []).map((step, i) => {
      const matches = obs.filter((x) => x.ordinal === i + 1)
      const o = matches.find((m) => m.outcome === 'fail') ?? matches[matches.length - 1]
      const stepOutcome = o ? o.outcome : 'skipped'
      return {
        exampleName: name,
        ordinal: i + 1,
        stepText: step.text,
        matchedExpression: step.stepDef.expression,
        contextKey: { exampleName: name, stepFile: fileStem(step.stepDef.expressionSourceFile) },
        outcome: stepOutcome,
        ...(stepOutcome === 'fail' ? { failure: toFailureArtifact(o?.error, step.matchSpan) } : {}),
      }
    })
    // The example's first line in this oath, as the run result has it: a step a
    // reference block spliced in has its line in another document.
    const firstStep = planned?.steps.find((s) => s.docPath === undefined) ?? planned?.steps[0]
    const firstLine = firstStep?.matchSpan.startLine ?? 0
    traceExamples.push({
      name,
      outcome,
      steps,
      ...(released.length > 0
        ? {
            releaseFailures: released.map((e) => ({
              kind: 'thrown' as const,
              line: firstLine,
              message: messageOf(e),
            })),
          }
        : {}),
    })
  }

  return {
    doc: toDocArtifact(doc),
    registry: toRegistryArtifact(registry, parameterTypes),
    plan: toPlanArtifact(execution),
    trace: { examples: traceExamples },
  }
}
