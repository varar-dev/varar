import type { NearMiss } from './near-miss.ts'
import type { Span } from './span.ts'

export type Severity = 'error' | 'warning'

export type Diagnostic = {
  readonly severity: Severity
  readonly code: DiagnosticCode
  readonly message: string
  readonly span: Span
}

export type DiagnosticCode =
  | 'ambiguous-match'
  | 'error-fence-without-step'
  | 'drift'
  | 'reference-not-found'
  | 'reference-empty'
  | 'reference-cycle'
  | 'ambiguous-anchor'
  | 'near-miss'
  | 'tag-attaches-to-nothing'
  | 'tag-merges-into-example'
  | 'oath-without-examples'
  | 'example-without-sensor'

// How loudly a configurable diagnostic is reported: not at all, as a warning
// (authoring tools show it, a run ignores it), or as an error (a run fails on
// it, as on any plan error).
export type DiagnosticLevel = 'off' | 'warn' | 'error'

// The level of each configurable diagnostic, by code: the `diagnostics` object
// of varar.config.json. Sparse — a code left out has its default level.
export type DiagnosticLevels = {
  readonly 'example-without-sensor'?: DiagnosticLevel
}

// The codes `diagnostics` may name, and the level each has when left out.
export const DEFAULT_DIAGNOSTIC_LEVELS: Required<DiagnosticLevels> = {
  'example-without-sensor': 'warn',
}

export type Candidate = {
  readonly expression: string
  readonly sourceFile: string
  readonly sourceLine: number
}

export type AmbiguousInput = {
  readonly text: string
  readonly span: Span
  readonly candidates: ReadonlyArray<Candidate>
}

// An oath that plans no example (#220). A file the `docs` globs match is
// declared an oath, so one in which nothing runs is a mistake: an oath written
// ahead of its steps, or a document that is not an oath at all. Not reported
// when a reference runs the oath's paragraphs elsewhere, or when another error
// already explains why nothing was planned.
export function oathWithoutExamples(input: { readonly span: Span }): Diagnostic {
  return {
    severity: 'error',
    code: 'oath-without-examples',
    message:
      'This oath has no example: no sentence in it matches a step. Write the steps, or leave the file out of the `docs` globs in varar.config.json.',
    span: input.span,
  }
}

// An example in which every step is a stimulus (#220). It checks nothing but
// that its steps don't throw; usually the sentence that states the outcome
// matches no step, so it is prose and the example passes while asserting less
// than it says. A warning or an error, as varar.config.json's `diagnostics`
// says (a warning when it says nothing).
export function exampleWithoutSensor(input: {
  readonly span: Span
  readonly severity: Severity
}): Diagnostic {
  return {
    severity: input.severity,
    code: 'example-without-sensor',
    message:
      "This example has no sensor, so it checks nothing but that its steps don't throw. Write a sensor for the outcome it describes.",
    span: input.span,
  }
}

// A tag comment (ADR 0020) whose next block is not a heading or a paragraph
// that belongs to an example: it tags nothing. An error, because a selection
// by tag would quietly shrink by the examples its author meant to tag.
export function tagAttachesToNothing(input: { readonly span: Span }): Diagnostic {
  return {
    severity: 'error',
    code: 'tag-attaches-to-nothing',
    message:
      'This tag comment tags nothing: put it directly above a heading, or above a paragraph that is an example.',
    span: input.span,
  }
}

// A tag comment above a heading (ADR 0020) whose section, subsections included,
// holds no example. It tags nothing just as one above prose does, and gets the
// same code: the section was declared to hold examples and none of its
// paragraphs runs (#220).
export function tagCoversNoExample(input: { readonly span: Span }): Diagnostic {
  return {
    severity: 'error',
    code: 'tag-attaches-to-nothing',
    message: 'This tag comment tags nothing: there is no example in what it covers.',
    span: input.span,
  }
}

// A tag comment above a paragraph that joins the example already open — a
// comment is not a delimiter, so the two paragraphs are one example. The tags
// still apply to that whole example; the author most likely forgot a `---`.
export function tagMergesIntoExample(input: { readonly span: Span }): Diagnostic {
  return {
    severity: 'warning',
    code: 'tag-merges-into-example',
    message:
      'This tag comment is above a paragraph that continues the example before it, so it tags that whole example. Add a `---` or a heading above the comment to start a new example.',
    span: input.span,
  }
}

export function ambiguousMatch(input: AmbiguousInput): Diagnostic {
  const lines = input.candidates
    .map((c) => `  '${c.expression}'    at ${c.sourceFile}:${c.sourceLine}`)
    .join('\n')
  return {
    severity: 'error',
    code: 'ambiguous-match',
    message: `Ambiguous step: "${input.text}"\nMatched by:\n${lines}`,
    span: input.span,
  }
}

// A paragraph the baseline recorded as an example no longer matches any step:
// drift. Rides the shared Diagnostic rail so every surface reports it the same
// way — a failing vitest/pytest test, an LSP squiggle.
// `span` points at the drifted paragraph. Cleared by accepting (update mode).
export function driftDetected(input: { readonly name: string; readonly span: Span }): Diagnostic {
  return {
    severity: 'error',
    code: 'drift',
    message:
      `This paragraph was an example and no longer matches any step (drift): "${input.name}".\n` +
      'Fix the step so it matches again, or accept it as prose (run in update mode).',
    span: input.span,
  }
}

// An `error` fence declares its example expected-to-fail, but the example has
// no runnable step to produce that failure (nothing matched, or the match was
// ambiguous). `span` points at the orphaned fence.
export function errorFenceWithoutStep(input: { readonly span: Span }): Diagnostic {
  return {
    severity: 'error',
    code: 'error-fence-without-step',
    message:
      'This `error` fence marks the example as expected-to-fail, but the example has no step to run.',
    span: input.span,
  }
}

// A reference block (ADR 0016) points at an oath the workspace does not hold.
// Never prose: a link-only block that resolves to nothing has no other reading,
// so it fails the run rather than degrading silently.
export function referenceNotFound(input: {
  readonly text: string
  readonly path: string
  readonly span: Span
}): Diagnostic {
  return {
    severity: 'error',
    code: 'reference-not-found',
    message:
      `Reference to "${input.text}" points at "${input.path}", which is not an oath in this ` +
      'workspace.\nCheck the path, and that the file is matched by the `docs` globs in ' +
      'varar.config.json.',
    span: input.span,
  }
}

// The referenced document exists but the section contributes no steps — a
// mistyped anchor, or a section that is pure prose.
export function referenceEmpty(input: {
  readonly text: string
  readonly path: string
  readonly slug: string
  readonly span: Span
}): Diagnostic {
  const where = input.slug === '' ? input.path : `${input.path}#${input.slug}`
  return {
    severity: 'error',
    code: 'reference-empty',
    message:
      `Reference to "${input.text}" resolves to "${where}", which contributes no steps.\n` +
      'Check the heading the anchor names, and that its section contains a matching paragraph.',
    span: input.span,
  }
}

// References may nest to any depth (depth is a style question, not a rule), so
// a chain that reaches a section already on it must be reported rather than
// recursed into.
export function referenceCycle(input: {
  readonly chain: ReadonlyArray<string>
  readonly span: Span
}): Diagnostic {
  return {
    severity: 'error',
    code: 'reference-cycle',
    message: `Reference cycle: ${input.chain.join(' → ')}.`,
    span: input.span,
  }
}

// The anchor a reference names belongs to more than one heading in the target
// file. GitHub would give the second a numeric suffix (`#setup-1`); sections
// here resolve through the scope stack, which cannot tell the two apart, so
// the reference is refused rather than splicing both in. Fails the run, like
// the other reference errors.
export function ambiguousAnchor(input: {
  readonly text: string
  readonly path: string
  readonly slug: string
  readonly headingLines: ReadonlyArray<number>
  readonly span: Span
}): Diagnostic {
  return {
    severity: 'error',
    code: 'ambiguous-anchor',
    message:
      `Reference to "${input.text}" is ambiguous: "${input.path}" has ` +
      `${input.headingLines.length} headings with the anchor "#${input.slug}" ` +
      `(lines ${input.headingLines.join(', ')}).\n` +
      'Rename the headings so each has an anchor of its own.',
    span: input.span,
  }
}

// A sentence that would match a step if it didn't start with a capital letter
// (#118). Matching is case-sensitive, so the sentence is silently prose. A
// warning, never an error: the sentence may be prose on purpose, and only an
// authoring tool (lint, the language server) reports it — never a run.
export function nearMiss(miss: NearMiss): Diagnostic {
  const fix = miss.suggestion
    ? `Write the expression's first word as an alternation to let the sentence open with it: "${miss.suggestion.expression}".`
    : 'Lower-case the first letter, or change the expression to accept it.'
  return {
    severity: 'warning',
    code: 'near-miss',
    message: `This sentence would match the step "${miss.stepDef.expression}" if it didn't start with a capital letter, so it is prose. ${fix}`,
    span: miss.span,
  }
}
