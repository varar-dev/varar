---
title: varar.config.json
description: Every key of the Varar config file — what it means, what it defaults to, and which tools read it.
---

One `varar.config.json` sits at the root of your project. It is the single
source of truth for **what is an oath** and **where the step definitions are**,
and the same file is read identically by the language server, the MCP server,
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
  "snippets": {},
  "groups": {
    "smoke": { "select": "tag", "tags": ["smoke"] }
  },
  "diagnostics": {
    "example-without-sensor": "error"
  }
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
of its own, for example `date.steps.ts`; see
[Scope](/reference/custom-parameters/#scope).

On the JVM ports, entries are fully-qualified class names rather than file
globs, because that is how the JVM loads them. An entry may also be a package
wildcard: `varar.*` includes every step class directly in the `varar` package
(star-import semantics — it does not recurse into sub-packages).

The editor and the MCP server read source rather than classes, so they
look for these entries where Maven and Gradle put sources: `varar.*` is every
`.java` and `.kt` file in `varar/` under `src/<source set>/java` or
`src/<source set>/kotlin`, in the project or in a module one directory down.
A class name finds the file named after it, so a Kotlin step file is found by
its class name only when the two agree. Use a package wildcard otherwise.

## `snippets`

An object mapping a language id (e.g. `typescript`) to a step-definition
template, used by the editor's **Generate Step Definition** action. Omit it to
use the built-in template for each language. See
[Editor support](/reference/editor-support/).

A template is text with `{{variable}}` placeholders:

| Variable | Holds |
| --- | --- |
| `{{role}}` | The chosen role: `stimulus` or `sensor`. |
| `{{alt}}` | The other role. |
| `{{expression}}` | The step expression, such as `I have {int} cukes`. |
| `{{args}}` | The handler's parameters, such as `state, count: number`. |
| `{{lambdaParams}}` | Kotlin's lambda header, such as `count: Int ->`. |
| `{{originalText}}` | The selected text. |

## `groups`

An object mapping a **group** name to one **selector**. A group is a named set
of examples; `VARAR_GROUP` picks one for a run, and only its examples run. The
rest are reported as skipped. See [Groups](#groups-and-varar_group) below.

```json
"groups": {
  "sql":     { "select": "glob", "include": ["varar/persistence/**"], "exclude": [] },
  "browser": { "select": "file", "path": "varar/browser.select" },
  "smoke":   { "select": "tag",  "tags": ["smoke", "browser"] }
}
```

- A group name is lower-case letters, digits and hyphens, not starting with a
  hyphen.
- `groups` defaults to `{}`.
- Each group has **exactly one** selector. To combine, say, a directory and a
  tag, declare two groups and run both.
- An example may be in any number of groups.

An unknown `select`, a missing field, or a field that belongs to another
selector is an error.

### `"select": "glob"`

`include` (required) and `exclude` (default `[]`), plain globs with the same
meaning as in [`docs`](#docs). The group is every example in the oaths they
match. An oath `docs` does not discover is in no group.

### `"select": "file"`

`path` names a **selection file**, committed beside your oaths. Its lines have
the shape of `varar.lock`'s, so a line can be copied from the lock:

```
# varar/browser.select
varar/library.md	Maya borrowed *Emma*, due back on June 1, 2026. She returns it on June 6, 2026 and owes a £2.50 late fee — 50p for each day overdue.
varar/yahtzee.md
```

- `path<TAB>key` selects the example whose key is that text.
- A path alone selects every example in that oath.
- Blank lines and lines starting with `#` are ignored. Order and duplicates
  don't matter, so `*.select merge=union` in `.gitattributes` is safe.
- A line that selects nothing is an **error** naming the file and line, so a
  selection can't shrink quietly when an example is reworded or deleted. Copy
  the example's new line from `varar.lock` to fix it.
- A missing selection file is an error too.

Rather than copy lines by hand, let Varar write them. Each of these creates
the file if needed, and adds nothing when the group already selects the
example:

- in an editor, the **Add this example to group "…"** code action on an
  example;
- for a coding agent, the [`add_to_group`](/reference/mcp/) MCP tool (with no
  line, the whole oath).

### `"select": "tag"`

`tags` lists tag names, without the `@`. An example is in the group when it
carries at least one of them. Tags are written in the oath as
[tag comments](/reference/examples/#tags).

### Groups and `VARAR_GROUP`

Set `VARAR_GROUP` to a group name when you run your test command:

```sh
VARAR_GROUP=smoke npx vitest run
```

- **Unset or empty**: every example runs.
- **A declared group**: only its examples run. Every other example is
  reported with the test framework's own skip, and as `skipped` in the
  [run results](/reference/run-results/).
- **Anything else**: the run fails before any example runs, naming the groups
  the config declares.

The variable works the same in every port. Planning, diagnostics and drift
detection still cover every example, whatever the group: `varar.lock` never
depends on `VARAR_GROUP`.

Each example's state factory receives the group on its run context, as
`group` (absent when none was picked), so one switch can choose both which
examples run and which driver they run against. See
[Run the same oaths at several levels](/how-to/run-oaths-at-several-levels/).

## `diagnostics`

The level of each configurable [diagnostic](/reference/diagnostics/), by code.

```json
"diagnostics": {
  "example-without-sensor": "error"
}
```

| Level | In the editor and the MCP server | In a run |
| --- | --- | --- |
| `off` | Not reported. | Ignored. |
| `warn` | A warning. | Ignored. |
| `error` | An error. | Fails, as on any other error diagnostic. |

One code is configurable:

| Code | Default | What it reports |
| --- | --- | --- |
| [`example-without-sensor`](/reference/diagnostics/#codes) | `warn` | An example in which every step is a stimulus. |

- `diagnostics` defaults to `{}`: every code has its default level.
- A code that is not in the table, or a level other than the three, is an
  error.
- The level is the same in every port: at `error`, the test command fails
  with one failing test named `varar:diagnostic:example-without-sensor` per
  example, located at the example.

## `$schema`

Accepted and ignored by Varar — it is there so your editor can validate and
complete the file.

## What is *not* in this file

The drift baseline is a separate, generated file: `varar.lock`, written by
the runner and committed alongside your oaths. See
[Drift detection](/reference/examples/#drift-detection), which also gives the
`.gitattributes` line that lets git merge it.
