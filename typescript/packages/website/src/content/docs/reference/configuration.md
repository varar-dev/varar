---
title: varar.config.json
description: Every key of the Varar config file — what it means, what it defaults to, and which tools read it.
---

One `varar.config.json` sits at the root of your project. It is the single
source of truth for **what is an oath** and **where the step definitions are**,
and the same file is read identically by the `varar` CLI, the language server,
and the test-framework adapters — so all of them always agree.

The file is the same in every language port. Unknown keys are an error rather
than being ignored, because a typo'd config that silently discovers nothing is
the worst failure mode this file has.

```json
{
  "$schema": "https://varar.dev/varar.config.schema.json",
  "docs": {
    "include": ["varar/**/*.md"],
    "exclude": ["varar/drafts/**"]
  },
  "steps": ["src/varar/**/*.steps.ts"],
  "snippets": {}
}
```

## `docs`

An object with `include` and `exclude`, both arrays of plain globs. A file is an
oath **iff** it matches `include` and does not match `exclude`.

- There is **no default**: an empty or absent `include` discovers nothing.
- Globs are plain — no `!` prefix. Exclusion is what `exclude` is for.
- The array shorthand (`"docs": [...]`) is not accepted; the object is the
  canonical shape.

The extension does not decide anything: a file is an oath because it matches
these globs, not because it is called `.md`.

Under vitest, the plugin drives vitest's own `include`/`exclude` from these
globs; see [Run oaths through vitest](/how-to/run-with-vitest/).

## `steps`

An array of globs matching your step-definition files. Also no default.

Every file that declares steps or [parameter types](/reference/custom-parameters/)
must match one of these globs. A file reached only through a plain `import` (or
`require`) from a step file still runs, but the editor reads step definitions
from the matched files alone, so it can't see what that file declares. Under
vitest, where test names are also worked out from the matched files before any
step code runs, the run fails with a `varar:steps-outside-globs` error naming
the file. To share a parameter type between step files, put it in a step file
of its own, for example `date.steps.ts`.

On the JVM ports, entries are fully-qualified class names rather than file
globs, because that is how the JVM loads them. An entry may also be a package
wildcard: `varar.*` includes every step class directly in the `varar` package
(star-import semantics — it does not recurse into sub-packages).

## `snippets`

An object mapping a language id (e.g. `typescript`) to a step-definition
template, used by the editor's **Generate Step Definition** action. Omit it to
use the built-in template for each language. See
[Editor support](/reference/editor-support/).

## `$schema`

Accepted and ignored by Varar — it is there so your editor can validate and
complete the file.

## What is *not* in this file

The drift baseline is a separate, generated file: `varar.lock.json`, written by
the runner and committed alongside your oaths. See
[Drift detection](/reference/examples/#drift-detection).

`varar.lock.json` is **rewritten on every run**, with a canonical two-space
indentation chosen so that a clean re-run produces no git diff. A formatter that
also claims the file will fight the runner over it indefinitely — each `vitest
run` rewriting it one way, each `prettier --write .` the other, on a file nobody
reads. Add it to your formatter's ignore list:

```text title=".prettierignore"
varar.lock.json
```

`varar init` does this for you when it finds a `.prettierignore` in the project.
