import type { DiagnosticLevels } from '@varar/core'

// Oath-doc discovery globs. `include` is globbed; anything also matching
// `exclude` is dropped. Both are plain globs — no `!` prefix semantics.
export type Globs = {
  readonly include: ReadonlyArray<string>
  readonly exclude: ReadonlyArray<string>
}

// A group's selector, as declared (ADR 0020). `glob` has the `docs` shape;
// `file` names a selection file; `tag` lists tag names.
export type Selector =
  | {
      readonly select: 'glob'
      readonly include: ReadonlyArray<string>
      readonly exclude: ReadonlyArray<string>
    }
  | { readonly select: 'file'; readonly path: string }
  | { readonly select: 'tag'; readonly tags: ReadonlyArray<string> }

// The parsed shape of varar.config.json — pure data, shared byte-for-byte with
// the Python/Java/Kotlin readers (see conformance/config/README.md).
export type ParsedConfig = {
  readonly docs: Globs
  readonly steps: ReadonlyArray<string>
  readonly snippets: Readonly<Record<string, string>>
  readonly groups: Readonly<Record<string, Selector>>
  // The level of each configurable diagnostic, by code. Sparse: a code the
  // config does not name is absent, and the planner gives it its default.
  readonly diagnostics: DiagnosticLevels
}

// The resolved config consumers receive.
export type Config = {
  readonly docs: Globs
  readonly steps: ReadonlyArray<string>
  readonly snippets: Readonly<Record<string, string>>
  readonly groups: Readonly<Record<string, Selector>>
  // The level of each configurable diagnostic, by code. Sparse: a code the
  // config does not name is absent, and the planner gives it its default.
  readonly diagnostics: DiagnosticLevels
}
