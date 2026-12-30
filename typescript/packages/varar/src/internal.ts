import {
  buildRegistry as buildRegistryCore,
  type Comparator,
  type ComparatorRegistration,
  type ExampleScope,
  type Registry,
  type StepHandler,
  type StepKind,
} from '@varar/core'
import { ExampleRun, type RunContext } from './run-context.ts'

type Entry = {
  readonly expression: string
  readonly sourceFile: string
  readonly sourceLine: number
  readonly handler: StepHandler
  readonly kind: StepKind
}

type CustomTypeDef = {
  readonly name: string
  readonly regexp: RegExp | ReadonlyArray<RegExp>
  readonly parse?: (...captures: string[]) => unknown
  readonly format?: (value: unknown) => string
  // Where it was declared, for the duplicate-name error.
  readonly sourceFile: string
  readonly sourceLine: number
}

let stepEntries: Entry[] = []
// One context factory per stepfile. Each .steps.ts that calls
// steps() owns its own slice of state; steps from different
// stepfiles never see each other's context.
const contextFactoriesByFile = new Map<string, (run: RunContext) => unknown | Promise<unknown>>()
let customTypes: CustomTypeDef[] = []
// Files that called the top-level param() or comparator(), which need not
// call steps().
const paramFiles = new Set<string>()
let comparators: ComparatorRegistration[] = []

function registerStep(expression: string, handler: StepHandler, kind: StepKind): void {
  const { sourceFile, sourceLine } = callerLocation()
  stepEntries.push({ expression, sourceFile, sourceLine, handler, kind })
}

// ─── Argument-type inference from the cucumber expression ───
// var's own port of cucumber-expressions' parameter grammar: map an expression
// literal's `{name}` placeholders to the types their parse functions produce.
// (Deliberately kept here rather than upstreamed — the parameter-extraction
// grammar is small and stable, and var's needs are narrow.) The one
// var-specific choice is the `AnyArg` fallback for a name with no known type:
// `any`, not `unknown`, so authors can still annotate a slot the inference can't
// reach — a custom type not declared via `.param()`, or the trailing
// data-table / doc-string arg the runtime appends.

// `any`, not `unknown`: an annotated fallback param (`code: string`) must stay
// assignable to its slot, which `unknown` would reject under parameter
// contravariance — the exact TS2345 that typed handlers used to hit.
// biome-ignore lint/suspicious/noExplicitAny: intentional flexible fallback slot
type AnyArg = any

// Built-in cucumber parameter-type name → the type its parse function produces.
interface BuiltInParameterTypes {
  int: number
  float: number
  double: number
  byte: number
  short: number
  long: number
  biginteger: bigint
  bigdecimal: string
  word: string
  string: string
  '': string
}

// Parameter-type names in the expression, in source order. Escape-aware:
// a brace escaped with a backslash (`\{`) is literal text, not a parameter.
type ParameterNames<
  S extends string,
  InParameter extends boolean = false,
  Current extends string = '',
  Names extends string[] = [],
> = S extends `\\${infer _Escaped}${infer Rest}`
  ? ParameterNames<Rest, InParameter, Current, Names>
  : S extends `{${infer Rest}`
    ? ParameterNames<Rest, true, '', Names>
    : S extends `}${infer Rest}`
      ? InParameter extends true
        ? ParameterNames<Rest, false, '', [...Names, Current]>
        : ParameterNames<Rest, false, '', Names>
      : S extends `${infer Char}${infer Rest}`
        ? InParameter extends true
          ? ParameterNames<Rest, true, `${Current}${Char}`, Names>
          : ParameterNames<Rest, false, Current, Names>
        : Names

// Resolve one parameter name to a type: a custom registry entry wins, then a
// built-in, then the `any` fallback.
type ResolveArg<Name extends string, Custom> = Name extends keyof Custom
  ? Custom[Name]
  : Name extends keyof BuiltInParameterTypes
    ? BuiltInParameterTypes[Name]
    : AnyArg

type MapArgs<Names extends readonly string[], Custom> = {
  [Index in keyof Names]: ResolveArg<Names[Index] & string, Custom>
}

// Parsed placeholders mapped to types, then any trailing arg (table/doc string)
// the runtime appends — that tail is `AnyArg` because the expression can't
// describe it.
type HandlerArgs<E extends string, Custom> = [...MapArgs<ParameterNames<E>, Custom>, ...AnyArg[]]

// State reaches a handler as `C` — exactly the type the author declared in
// `steps<C>(…)`, unwrapped. Varar neither freezes it at runtime nor rewrites it
// at the type level: how immutable the state is, is the author's call, expressed
// with `readonly` in their own state type. A mapped `Readonly`/`DeepReadonly`
// here would recurse into class instances and strip their private brands, so a
// state holding a DB client or page object would stop being assignable to the
// very type it came from.

// A stimulus handler receives `state` plus the args inferred from the expression
// `E` (built-in parameter types, plus any `Custom` types declared via
// `.param()`), so `(state, name) => …` types `name` without an annotation and
// without TS2345. It EVOLVES state by RETURNING the next state — or nothing, for
// no change.
//
// The return is `C`, not `Partial<C>`: the runtime REPLACES state with what it
// gets back, so a return that leaves a field out drops it. Typing it partial
// would type-check the one thing the semantics forbid, and every later step
// would keep the full `C` type over a value that had silently lost keys.
type StimulusFn<C = unknown, Custom = Record<never, never>> = <E extends string>(
  expression: E,
  handler: (
    state: C,
    ...args: HandlerArgs<E, Custom>
    // biome-ignore lint/suspicious/noConfusingVoidType: mirrors the outer void; async handlers that return nothing satisfy Promise<void>, which is assignable here
  ) => C | void | Promise<C | void>,
) => void

// A sensor is an OBSERVER: it reads `state` and may RETURN a value for the pure
// core to compare against the Markdown. That return shape is independent of the
// captured args — a by-index column tuple, a header-bound row object, a whole
// reproduced table, or a doc-string tuple — so `R` is inferred freely from the
// handler body. A sensor never changes state.
type SensorFn<C = unknown, Custom = Record<never, never>> = <E extends string, R>(
  expression: E,
  handler: (state: C, ...args: HandlerArgs<E, Custom>) => R | Promise<R>,
) => void

// The step-authoring surface returned by `steps()`: the three roles a step
// file needs, all hanging off one object. `param` declares a custom parameter
// type AND widens `Custom` at the type level, so a later `{name}` in a stimulus
// or sensor expression resolves to that type without an annotation.
//
// `param` has two forms. Inline — `.param(name, regexp, parse, format)` —
// declares a type used by this file alone. Shared — `.param(definition)` —
// takes a definition the top-level `param()` made, so a type is declared ONCE
// and each file that uses it imports it. Parameter types live in one registry
// for the whole project either way: a `{name}` resolves in every step file,
// and declaring the same name twice is an error.
//
// `param` is CHAINABLE: each call returns a `Steps` whose `Custom` gained this
// type, so `stimulus`/`sensor` read off the accumulated map. Declaring params
// via a returned-and-reassigned chain (rather than an up-front object) is what
// preserves inference — `stimulus`/`sensor` must be reached *after* the params
// they use. A file with no custom types can still destructure
// `const { stimulus, sensor } = steps(factory)`; built-in `{int}`/`{word}`
// inference doesn't depend on `Custom`.
//
// `parse` is a VARARGS function over the capture groups — cucumber-expressions
// passes each group as a separate argument. Omitted, the parameter stays the
// matched text (`T` defaults to `string`). `format` is the inverse: value →
// the document's notation, used only to display the actual side of a parameter
// mismatch. Because `param` is generic per call, `format`'s value is typed `T`
// — the exact return of this call's `parse` — so an unannotated `format: (m) =>
// …` is contextually typed and the parse/format pairing is checked.
// What declares a parameter type, wherever it is declared — inline on a
// builder or with the top-level `param()`. `parse` is varargs over the capture
// groups; omitted, the value stays the matched text. `format` is its inverse,
// typed by what `parse` returns.
type ParamDeclaration<Name extends string, T> = [
  name: Name,
  regexp: RegExp | ReadonlyArray<RegExp>,
  parse?: (...captures: string[]) => T,
  format?: (value: T) => string,
]

declare const paramValue: unique symbol

// A parameter type as a value: what the top-level `param()` returns. `Name` and
// `T` (the type `parse` produces) ride along at the type level so a builder
// handed this definition can type `{name}` in its expressions.
export interface Param<Name extends string = string, T = unknown> {
  readonly name: Name
  // Type-only carrier for `T`, never present at runtime.
  readonly [paramValue]?: T
}

export interface Steps<C = Record<string, never>, Custom = Record<never, never>> {
  param<const Name extends string, T = string>(
    ...declaration: ParamDeclaration<Name, T>
  ): Steps<C, Custom & Record<Name, T>>
  // The shared form: a definition made by the top-level `param()`, usually
  // imported from the step file that declares it. Registers nothing new — the
  // definition is already in the project's one registry — but brings its type
  // into THIS file's inference, and the import says where `{name}` comes from.
  param<const Name extends string, T>(
    definition: Param<Name, T>,
  ): Steps<C, Custom & Record<Name, T>>
  readonly stimulus: StimulusFn<C, Custom>
  readonly sensor: SensorFn<C, Custom>
}

// Non-generic runtime view of the builder. The three methods just push into the
// module-level accumulators; `param` returns the same object (the widening is
// purely type-level). Kept separate from the generic public `Steps<C, Custom>`
// so `param`'s self-referential return type doesn't need to be inferred here —
// `steps()` casts this to the public contract, which drives all author-facing
// inference.
interface StepsRuntime {
  param(
    nameOrDefinition: string | CustomTypeDef,
    regexp?: RegExp | ReadonlyArray<RegExp>,
    parse?: (...captures: string[]) => unknown,
    format?: (value: unknown) => string,
  ): StepsRuntime
  stimulus(expression: string, handler: StepHandler): void
  sensor(expression: string, handler: StepHandler): void
}

// The factory is OPTIONAL: a step file whose steps are pure (nothing to
// arrange, nothing to evolve) calls `steps()` bare and its handlers receive an
// empty state. `C` then defaults to `Record<string, never>`, so a stimulus can
// only return `{}`/nothing and a sensor can't read phantom fields.
//
// The factory receives the example's run context: `run.use(resource)` has a
// resource it acquires released when the example ends (ADR 0021).
export function steps<C = Record<string, never>>(
  factory?: (run: RunContext) => C | Promise<C>,
): Steps<C> {
  const { sourceFile } = callerLocation()
  if (contextFactoriesByFile.has(sourceFile)) {
    throw new Error(`steps() called more than once in ${sourceFile}`)
  }
  contextFactoriesByFile.set(sourceFile, (factory ?? (() => ({}))) as (run: RunContext) => unknown)
  const self: StepsRuntime = {
    param(nameOrDefinition, regexp, parse, format) {
      if (typeof nameOrDefinition === 'string') {
        if (regexp === undefined) {
          throw new Error(`parameter type "${nameOrDefinition}" needs a regexp`)
        }
        customTypes.push(customType(nameOrDefinition, regexp, parse, format))
      } else if (!customTypes.includes(nameOrDefinition)) {
        // Already registered by the top-level param() that made it — unless
        // the builder was reset since (a test harness re-running step code).
        customTypes.push(nameOrDefinition)
      }
      return self
    },
    stimulus(expression, handler) {
      registerStep(expression, handler, 'stimulus')
    },
    sensor(expression, handler) {
      registerStep(expression, handler, 'sensor')
    },
  }
  return self as unknown as Steps<C>
}

function customType(
  name: string,
  regexp: RegExp | ReadonlyArray<RegExp>,
  parse?: (...captures: string[]) => unknown,
  format?: (value: unknown) => string,
): CustomTypeDef {
  // Called only from the two author-facing `param`s, both in this module, so
  // the first frame outside it is the declaring step file.
  return {
    name,
    regexp,
    ...(parse ? { parse } : {}),
    ...(format ? { format } : {}),
    ...callerLocation(),
  }
}

// Declare a parameter type ONCE, as a value, for several step files to share.
// It joins the project's one registry here, so `{name}` resolves in every step
// file whatever order they load in; a file passes the returned definition to
// its builder — `steps(factory).param(definition)` — to have `{name}` typed
// in its handlers. Call it from a file the `steps` globs match, like steps().
export function param<const Name extends string, T = string>(
  ...[name, regexp, parse, format]: ParamDeclaration<Name, T>
): Param<Name, T> {
  const definition = customType(
    name,
    regexp,
    parse as ((...captures: string[]) => unknown) | undefined,
    format as ((value: unknown) => string) | undefined,
  )
  customTypes.push(definition)
  paramFiles.add(definition.sourceFile)
  return definition as unknown as Param<Name, T>
}

// Register what compares a sensor's return with an image in the oath (ADR
// 0023). Varar compares no images itself: a step whose sentence is followed by
// an image block hands the image (where it is, its media type) and whatever
// the sensor returned to the comparator registered for that media type —
// `image/png`, or `image/*` for every image type not registered exactly. The
// comparator reads both sides however it likes and answers nothing when they
// are equal, or `{ actual, artifacts? }`: one line saying how they differ, and
// the images that show it. One comparator per media type for the whole
// project; call it from a file the `steps` globs match, like steps().
export function comparator(mediaType: string, compare: Comparator): void {
  const location = callerLocation()
  comparators.push({ mediaType, compare, ...location })
  paramFiles.add(location.sourceFile)
}

// The two context ports the core's executePlan calls (ADR 0021): create a step
// file's state for one example, and release what its factory `use`d once the
// example ends. `scope` tells one example's run from another's.
export type StateContexts = {
  readonly createContext: (stepFile: string, scope: ExampleScope) => unknown | Promise<unknown>
  readonly releaseContext: (
    stepFile: string,
    state: unknown,
    failure: unknown,
    scope: ExampleScope,
  ) => Promise<ReadonlyArray<unknown>>
}

// `group` is the group picked for the run (ADR 0020); every factory receives it
// on its run context.
export function contextFactory(group?: string): StateContexts {
  const runs = new WeakMap<ExampleScope, Map<string, ExampleRun>>()
  return {
    createContext(stepFile, scope) {
      const run = new ExampleRun(group)
      const byFile = runs.get(scope) ?? new Map<string, ExampleRun>()
      byFile.set(stepFile, run)
      runs.set(scope, byFile)
      const f = contextFactoriesByFile.get(stepFile)
      return f ? f(run.context) : {}
    },
    async releaseContext(stepFile, _state, failure, scope) {
      const run = runs.get(scope)?.get(stepFile)
      return run ? run.release(failure) : []
    },
  }
}

// The files that called steps() or param(), as their stack frames name them. An adapter
// that plans before any step code runs (the vitest plugin scans only the files
// its `steps` globs match) compares these against that set: a call from
// anywhere else registered steps or parameter types the build-time plan could
// not see.
export function stepFilesCalled(): ReadonlyArray<string> {
  return [...new Set([...contextFactoriesByFile.keys(), ...paramFiles])]
}

export function buildRegistry(): Registry {
  return buildRegistryCore({
    parameterTypes: customTypes.map((t) => ({
      name: t.name,
      regexp: t.regexp as RegExp | ReadonlyArray<RegExp>,
      ...(t.parse ? { parse: t.parse } : {}),
      ...(t.format ? { format: t.format } : {}),
      sourceFile: t.sourceFile,
      sourceLine: t.sourceLine,
    })),
    steps: stepEntries.map((e) => ({
      expression: e.expression,
      expressionSourceFile: e.sourceFile,
      expressionSourceLine: e.sourceLine,
      handler: e.handler,
      kind: e.kind,
    })),
    comparators,
  })
}

// Conformance-harness accessor: the custom parameter types accumulated by
// steps().param() since the last _resetBuilder, projected to the {name, regexp}
// wire shape toRegistryArtifact serializes. regexp is the bare pattern
// source (RegExp.source — no flags/delimiters), the cross-port convention
// every language's registry golden uses. Internal-only: exported via
// @varar/varar/registry beside _resetBuilder, never from the package root.
export function _customParameterTypes(): ReadonlyArray<{
  readonly name: string
  readonly regexp: string
}> {
  return customTypes.map((t) => {
    if (Array.isArray(t.regexp)) {
      throw new Error(
        `parameter type "${t.name}": regexp arrays are not supported by the conformance projection yet`,
      )
    }
    return { name: t.name, regexp: (t.regexp as RegExp).source }
  })
}

export function _resetBuilder(): void {
  stepEntries = []
  contextFactoriesByFile.clear()
  customTypes = []
  paramFiles.clear()
  comparators = []
}

// Parse one stack frame into its file path and line, stripping the engine's
// framing: V8's `at fn (path:line:col)` / `at path:line:col`, and Firefox/JSC's
// `fn@url:line:col` / `@url:line:col`. The file class excludes `@`, `(` and
// whitespace so the function-name prefix never leaks into the path — the paths
// must compare equal across frames of the same module (see below).
function parseFrame(line: string): { file: string; line: number } | undefined {
  const m = /(?:@|\(|\s)?([^\s@(]+):(\d+):\d+\)?\s*$/.exec(line)
  return m ? { file: m[1] ?? '', line: Number(m[2] ?? 0) } : undefined
}

function callerLocation(): { sourceFile: string; sourceLine: number } {
  return _callerLocationFromStack(new Error('locate').stack ?? '')
}

// Split out from callerLocation so it can be unit-tested against real V8,
// SpiderMonkey and JSC stack strings without a browser.
//
// The deepest parseable frame is callerLocation's own — its file identifies
// *this* module: a real source path when loaded from disk (`.../var/src/…` or
// `.../var/dist/…`), or a bundled chunk when a runner bundles the package (the
// website's Web Worker). Every internal frame — callerLocation, steps,
// registerStep, the param/stimulus/sensor closures — shares that file, so the
// first frame with a *different* file is the step author's. Keying on file
// identity instead of a hardcoded `/var/src/internal` substring is what makes
// this work once bundled: the old substring never appears in a minified chunk,
// and on engines whose stack omits the `Error:` header (Firefox/JSC) steps and
// registerStep would otherwise resolve to different internal frames, keying the
// context factory under mismatched paths — the exact cause of a lost state
// factory (`state.<field> is undefined`) in the bundled worker.
export function _callerLocationFromStack(stack: string): {
  sourceFile: string
  sourceLine: number
} {
  let selfFile: string | undefined
  for (const line of stack.split('\n')) {
    const frame = parseFrame(line)
    if (!frame) continue
    if (selfFile === undefined) {
      selfFile = frame.file
      continue
    }
    if (frame.file !== selfFile) return { sourceFile: frame.file, sourceLine: frame.line }
  }
  return { sourceFile: '<unknown>', sourceLine: 0 }
}
