---
title: MCP server
description: The Model Context Protocol server a coding agent uses to list steps, check oaths for problems, and rename a step without losing a sentence.
---

`varar-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io)
server for coding agents. It ships in the `@varar/server` package, beside the
language server. It runs over stdio, from the project root, and gives an
agent the same engine as the [language server](/reference/editor-support/): it
reads step definitions statically, in every language, and runs no tests.

```bash
npx -y -p @varar/server varar-mcp
```

Configure your agent to start that command in the project directory. Where the
agent starts servers elsewhere, pass the project with `--root <dir>`. Without
`--root`, the server uses `CLAUDE_PROJECT_DIR` when it is set, else its working
directory. It needs Node.js, but the project can be in any language.

## Tools

Every tool re-reads the workspace first, so it sees edits made since the
previous call. Paths are relative to the project root; lines and columns are
1-based.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `init` | `target`?, `dry_run`? | Sets Varar up in the project. See [Setting a project up](#setting-a-project-up). |
| `list_steps` | — | Every step definition: `expression`, `kind` (`stimulus` or `sensor`), `file`, `line`, and `uses`, the number of sentences it matches. |
| `diagnostics` | `path` (optional) | What the editor would underline: every [diagnostic code](/reference/diagnostics/), such as `drift`, `ambiguous-match`, broken references, `near-miss`, `example-without-sensor` and `orphan-step`. With `path`, only those in that file, which can be a step file. Each has `path`, `line`, `col`, `severity`, `code` and `message`. |
| `list_prose` | `path` (optional) | What each oath runs and what it only says. Per oath: `path`, `examples`, and its `sections`, each with its `headings`, its own `examples` count, and `prose`: the `line` and `text` of every paragraph that matches no step. A paragraph that a reference runs elsewhere is not prose. |
| `draft_step` | `text`, `path`?, `line`?, `role`? | A step definition drafted for a sentence: `code` to paste into a step file, its `expression`, and the `language`, chosen as the editor's "define step" action chooses it, and the `role` it was drafted with. With `path` and `line`, the role is [guessed from where the sentence sits in its example](/reference/editor-support/#generate-step-definition-from-selection); `role` (`stimulus` or `sensor`) overrides the guess. Writes nothing. |
| `plan_rename` | `from`, `to` | The edits a rename would make: the expression, and every sentence it matches. Writes nothing. |
| `rename_step` | `from`, `to` | Makes those edits, and lists the files written. |
| `accept_drift` | `path` | Records the oath's paragraphs that stopped being examples as prose in `varar.lock`. For deliberate drift only. |
| `accept_mismatch` | `path`, `line`?, `group`? | Makes the oath say what the software did in the last test run: replaces each mismatched cell's text with the actual value, and copies an image the run produced over the one the oath points at. With `line`, only the example on that line; with `group`, the result of the run that picked that group. Returns `edits`, `copied` and `skipped`, each skipped cell with its reason. See [Accept a mismatch](/how-to/accept-a-mismatch/). |
| `add_to_lock` | `path`, `line` | Records the paragraph at `line` in `varar.lock` [before any step matches it](/reference/examples/#recording-a-paragraph-before-its-step-exists), so it is drift until one does. Refuses a paragraph that already is an example, or that sits in a section another example references. |
| `add_to_group` | `group`, `path`, `line`? | Adds the example at `line`, or with no line the whole oath, to a [`file` group](/reference/configuration/#select-file)'s selection file. Refuses a group of another kind. |

`plan_rename` and `rename_step` refuse
[some renames](/reference/rename/#what-it-refuses), and change nothing. A
refusal comes back as a tool result with `isError: true` and the reason, so
the agent can act on it.

## Setting a project up

`init` is the one tool that works in a project with no `varar.config.json`.
It writes:

- `varar.config.json`, with oaths in `varar/` and steps at the language's
  conventional place;
- a first oath, `varar/deep-thought.md`, and the step definition it needs;
- what the test framework needs to run them: a vitest plugin entry, a JUnit
  suite class, an RSpec or Minitest bridge and Rakefile task, a `[[test]]`
  target in `Cargo.toml`, and so on;
- `varar.lock merge=union` in `.gitattributes`, and `.varar/` in a `.gitignore`
  the project already has.

It never overwrites a file. A file that must change is edited only when it has
a shape `init` recognises for certain. Otherwise the file is left alone, and
the report gives the text to add by hand.

The `target` is a language and test framework. Omit it and the project's own
files decide. When they fit more than one target, or none, the tool refuses
and lists the targets to choose from.

| Language | Targets |
| --- | --- |
| TypeScript | `typescript-vitest` |
| Python | `python-pytest`, `python-unittest` |
| Java | `java-junit-maven`, `java-junit-gradle` |
| Kotlin | `kotlin-junit`, `kotlin-kotest` |
| Ruby | `ruby-rspec`, `ruby-minitest` |
| Rust | `rust-cargotest` |
| C# | `csharp-vstest` |
| Go | `go-gotest` |
| Dart | `dart-test`, `flutter-test` |

Each target is named after the
[sample project](https://github.com/varar-dev/varar-examples) that shows the
same setup working.

The result has `target`, `reason` (why that target), `written` (the files
created or edited), `manual` (the files left for you to edit), `commands` and
`report`. Run the `commands` in order: they add the Varar dependency where the
package manager has a command for that, then run the tests. Maven and Gradle
have no such command, so there `init` edits the build file. With `dry_run` the
tool reports the same and writes nothing.

The editor offers the same thing as
[Set Up This Project](/reference/editor-support/#set-up-this-project).

## Version check

When the server starts it asks the npm registry for the newest `@varar/server`. If
one is out, the first tool result after that carries a second text block that
says so and how to update. It appears once per session, and a tool call never
waits for it.

The request is a plain `GET` for a public document and sends nothing about your
project. It is skipped when `CI` is set. To turn it off, set
`VARAR_NO_VERSION_CHECK=1` in the server's environment.
