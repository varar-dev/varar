// `init` sets Varar up in an existing project: a config, a first oath and its
// steps, and whatever the project's test framework needs to run them.
//
// Planning is pure. A target reads the project through `ProjectView` and
// answers with the steps to take; nothing here touches the filesystem. The
// shell (apply.ts) builds the view from a directory and carries the plan out.

export type ProjectView = {
  // Every file of the project, as paths relative to its root with `/`
  // separators. Dependency and build directories are left out.
  readonly paths: ReadonlySet<string>
  // The text of one of them, or undefined when it is not there.
  readonly read: (path: string) => string | undefined
}

// What planning may ask of the outside world besides the project's files.
export type InitChecks = {
  // Does this source parse as TypeScript? An edit to a config the user wrote
  // is verified before it is offered.
  readonly parsesAsTypeScript: (source: string) => boolean
}

export type InitStep =
  // A file that is not there yet.
  | { readonly kind: 'create'; readonly path: string; readonly content: string }
  // A file the project already has, with what was added to it.
  | {
      readonly kind: 'update'
      readonly path: string
      readonly content: string
      readonly what: string
    }
  // Nothing to do, and why.
  | { readonly kind: 'skip'; readonly path: string; readonly why: string }
  // An edit init will not make, because the file is not a shape it can change
  // safely. The person, or the agent, makes it from `snippet`.
  | {
      readonly kind: 'manual'
      readonly path: string
      readonly why: string
      readonly snippet: string
    }

export type InitPlan = {
  readonly target: string
  readonly steps: ReadonlyArray<InitStep>
  // Commands to run afterwards, in order: installing what the plan added, then
  // the project's test command.
  readonly commands: ReadonlyArray<string>
}

export type InitTarget = {
  // The name of the sample project in examples/ that shows this setup working.
  readonly id: string
  // The `id` of the language in languages.json.
  readonly language: string
  // Why this project looks like the target, or undefined when it does not.
  readonly detect: (project: ProjectView) => string | undefined
  readonly plan: (project: ProjectView, checks: InitChecks, version: string) => InitPlan
}
