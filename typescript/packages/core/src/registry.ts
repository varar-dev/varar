import {
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
} from '@cucumber/cucumber-expressions'
import { type ComparatorRegistration, isMediaTypePattern } from './comparator.ts'
import { type StepScan, stepScan } from './step-index.ts'
import type { StepKind } from './step-role.ts'

export type StepHandler = (
  state: unknown,
  ...args: ReadonlyArray<unknown>
) => unknown | Promise<unknown>

export type StepRegistration = {
  readonly expression: string
  readonly expressionSourceFile: string
  readonly expressionSourceLine: number
  readonly handler: StepHandler
  readonly compiled: CucumberExpression
  // Derived from `compiled` when the step is registered: what the matcher
  // scans sentences with.
  readonly scan: StepScan
  readonly kind?: StepKind
}

// A parameter type's display formatter: value → the document's notation.
// Presentation only — never part of matching or comparison verdicts.
export type ParameterFormat = (value: unknown) => string

export type Registry = {
  readonly steps: ReadonlyArray<StepRegistration>
  readonly parameterTypes: ParameterTypeRegistry
  // Per parameter-type display formatters, keyed by type name. Kept beside
  // the cucumber-expressions registry because ParameterType can't carry one.
  readonly formats: ReadonlyMap<string, ParameterFormat>
  // What compares a sensor's return with an image block, per media type
  // (ADR 0023). Empty unless the project registers one: Varar ships none.
  readonly comparators: ReadonlyArray<ComparatorRegistration>
}

// Markdown emphasis, as a built-in {emph} parameter type. Matches the uniform
// emphasis notations (bold-italic, bold, italic; `*` and `_` delimiters),
// ordered longest-delimiter-first so `**x**` isn't half-eaten by the `*`
// branch. Each branch captures the inner text in its own group, so only the
// outermost delimiter pair is stripped (`**_x_**` → `_x_`) and editors
// highlight the value, not the markers.
export const EMPH_REGEXP =
  /\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_/

// Seed Varar's own built-in parameter types (beyond cucumber-expressions'
// int/float/string/word). Shared by every port so oaths match identically.
function seedBuiltins(registry: Registry): Registry {
  return defineParameterType(registry, {
    name: 'emph',
    regexp: EMPH_REGEXP,
    // Exactly one alternation branch matches, so exactly one group is defined.
    parse: (...groups: ReadonlyArray<string | undefined>) =>
      groups.find((g) => g !== undefined) ?? '',
    // Emphasis is distinctive notation; don't auto-suggest it in snippets.
    useForSnippets: false,
    // Mismatch display renders the value back in single-asterisk emphasis.
    format: (value) => `*${String(value)}*`,
  })
}

// How a {string} is written: in double quotes, in single quotes when the text
// has a double quote and no single one, and with the double quotes escaped
// when it has both.
export function formatString(value: unknown): string {
  const text = String(value)
  if (!text.includes('"')) return `"${text}"`
  if (!text.includes("'")) return `'${text}'`
  return `"${text.replaceAll('"', '\\"')}"`
}

// cucumber-expressions' own types have no formatter; these write a value the
// way the oath does, so a mismatch on one can be accepted (ADR 0024).
const BUILTIN_FORMATS: ReadonlyArray<readonly [string, ParameterFormat]> = [
  ['int', String],
  ['float', String],
  ['word', String],
  ['string', formatString],
]

export function createRegistry(): Registry {
  return seedBuiltins({
    steps: [],
    parameterTypes: new ParameterTypeRegistry(),
    formats: new Map(BUILTIN_FORMATS),
    comparators: [],
  })
}

export type StepInput = Omit<StepRegistration, 'compiled' | 'scan'>

export function addStep(registry: Registry, input: StepInput): Registry {
  const duplicate = registry.steps.find((s) => s.expression === input.expression)
  if (duplicate) {
    throw new Error(
      `duplicate step definition for "${input.expression}" at ${duplicate.expressionSourceFile}:${duplicate.expressionSourceLine} and ${input.expressionSourceFile}:${input.expressionSourceLine}`,
    )
  }
  const compiled = new CucumberExpression(input.expression, registry.parameterTypes)
  const next: StepRegistration = { ...input, compiled, scan: stepScan(compiled) }
  return { ...registry, steps: [...registry.steps, next] }
}

export type ParameterTypeInput<T = unknown> = {
  readonly name: string
  readonly regexp: RegExp | string | ReadonlyArray<RegExp | string>
  // Identity by default — turns the matched substring into the handler's
  // argument. Override to coerce (e.g. number, Date, domain object).
  readonly parse?: (...groups: string[]) => T
  // Whether this type can be auto-suggested when generating a snippet from
  // arbitrary text. Defaults to true.
  readonly useForSnippets?: boolean
  // Take priority over built-in {string}/{int}/etc. when generating a regex
  // for an existing string match. Rarely needed.
  readonly preferForRegexpMatch?: boolean
  // Inverse of `parse`: render a value in the document's notation.
  // Used only to display the actual side of a parameter mismatch.
  readonly format?: (value: T) => string
}

export function defineParameterType<T = unknown>(
  registry: Registry,
  input: ParameterTypeInput<T>,
): Registry {
  // ParameterTypeRegistry.defineParameterType mutates in place; the registry
  // object reference is intentionally shared across all step compilations.
  const pt = new ParameterType<T>(
    input.name,
    input.regexp as RegExp | string | RegExp[] | string[],
    null,
    input.parse ?? ((raw: string) => raw as unknown as T),
    input.useForSnippets ?? true,
    input.preferForRegexpMatch ?? false,
    false,
  )
  registry.parameterTypes.defineParameterType(pt)
  if (!input.format) return registry
  const formats = new Map(registry.formats)
  formats.set(input.name, input.format as ParameterFormat)
  return { ...registry, formats }
}

// A parameter type as a step file declared it: the type, plus where.
export type ParameterTypeDefinition = ParameterTypeInput & {
  readonly sourceFile?: string
  readonly sourceLine?: number
}

const at = (file: string | undefined, line: number | undefined): string =>
  file === undefined ? '<unknown>' : `${file}:${line ?? 0}`

// Build a registry from everything a project's step files declared. Parameter
// types are defined FIRST, then every step is compiled against all of them, so
// a type is usable by any step whatever order the files loaded in — the
// cross-port contract conformance bundle 29 pins. `addStep` and
// `defineParameterType` above are the order-dependent folds this is made of.
//
// Comparators (ADR 0023) are keyed by media type the same way: one per media
// type for the whole project.
//
// A project has one set of parameter types, so three declarations are errors
// here rather than surprises later: a name declared twice, a name that
// redeclares a built-in, and a step naming a type nobody declared.
export function buildRegistry(input: {
  readonly parameterTypes: ReadonlyArray<ParameterTypeDefinition>
  readonly steps: ReadonlyArray<StepInput>
  readonly comparators?: ReadonlyArray<ComparatorRegistration>
}): Registry {
  let registry = createRegistry()
  const declared = new Map<string, ParameterTypeDefinition>()
  for (const definition of input.parameterTypes) {
    const { sourceFile, sourceLine, ...type } = definition
    const where = at(sourceFile, sourceLine)
    const earlier = declared.get(type.name)
    if (earlier) {
      throw new Error(
        `duplicate parameter type {${type.name}} at ${at(earlier.sourceFile, earlier.sourceLine)} and ${where}: a parameter type is declared once for the whole project`,
      )
    }
    if (registry.parameterTypes.lookupByTypeName(type.name)) {
      throw new Error(
        `parameter type {${type.name}} at ${where} redeclares a built-in parameter type`,
      )
    }
    declared.set(type.name, definition)
    registry = defineParameterType(registry, type)
  }
  for (const comparator of input.comparators ?? []) {
    const where = at(comparator.sourceFile, comparator.sourceLine)
    if (!isMediaTypePattern(comparator.mediaType)) {
      throw new Error(
        `comparator for "${comparator.mediaType}" at ${where}: a comparator is registered for a media type (image/png) or a whole type (image/*)`,
      )
    }
    const earlier = registry.comparators.find((c) => c.mediaType === comparator.mediaType)
    if (earlier) {
      throw new Error(
        `duplicate comparator for ${comparator.mediaType} at ${at(earlier.sourceFile, earlier.sourceLine)} and ${where}: a media type has one comparator for the whole project`,
      )
    }
    registry = { ...registry, comparators: [...registry.comparators, comparator] }
  }
  for (const step of input.steps) {
    try {
      registry = addStep(registry, step)
    } catch (error) {
      const undefinedType = /Undefined parameter type '([^']*)'/.exec(
        error instanceof Error ? error.message : '',
      )
      if (!undefinedType) throw error
      throw new Error(
        `Undefined parameter type {${undefinedType[1]}} in step "${step.expression}" at ${at(step.expressionSourceFile, step.expressionSourceLine)}: no step file declares it`,
        { cause: error },
      )
    }
  }
  return registry
}
