---
name: varar-setup
description: Set Varar up in this project — detect the language and test framework, install Varar, configure it, run a first oath, see it fail on purpose, then wire up the editor and the project's Varar style. Use when the user asks to install, add, set up or try Varar (varar.dev) in a project, or when a Varar tool reports that the project has no varar.config.json.
---

# Set up Varar

Take the user from nothing to an oath they have seen kept and seen broken, in their
own project and test framework. Work in this order, and confirm with the user
before anything that edits files outside the project or installs software
globally.

## 1. Check what is already there

- A `varar.config.json` means Varar is already set up. Say so, run the test
  command once to show its state, and offer only the later steps (editor, style)
  that are missing.
- Otherwise identify the **language** and **test framework** from the project's
  files. If the user named one, use it. If the project has several (a
  monorepo), ask which package to set up, and work in that directory.

| Look for | Language / framework | Example project |
| --- | --- | --- |
| `package.json` with `vitest` | TypeScript + vitest | `typescript-vitest` |
| `pom.xml` | Java + JUnit + Maven | `java-junit-maven` |
| `build.gradle(.kts)` with Java sources | Java + JUnit + Gradle | `java-junit-gradle` |
| `build.gradle.kts` with Kotlin, JUnit | Kotlin + JUnit | `kotlin-junit` |
| `build.gradle.kts` with Kotlin, Kotest | Kotlin + Kotest | `kotlin-kotest` |
| `pyproject.toml` with `pytest` | Python + pytest | `python-pytest` |
| `pyproject.toml` / `setup.py`, `unittest` only | Python + unittest | `python-unittest` |
| `Gemfile` with `rspec` | Ruby + RSpec | `ruby-rspec` |
| `Gemfile` with `minitest` | Ruby + Minitest | `ruby-minitest` |
| `Cargo.toml` | Rust + cargo test | `rust-cargotest` |
| `*.csproj` | C# + dotnet test | `csharp-vstest` |
| `go.mod` | Go + go test | `go-gotest` |
| `pubspec.yaml` with `test` | Dart + package:test | `dart-test` |
| `pubspec.yaml` with `flutter` | Flutter + flutter test | `flutter-test` |

Varar for Dart and Flutter isn't on pub.dev yet. Say so, and offer to wait
for the release rather than wiring the project to unpublished packages.

A JavaScript project without vitest (jest, mocha, …) has no adapter yet. Say
so, and offer vitest alongside the existing runner rather than replacing it.

`typescript-vitest-levels` is not a starting point for setup. It shows one set
of oaths run against two levels of a system (in process, and through HTTP), and
is worth pointing to when the user asks how to do that.

Say what you detected and what you are about to do, and let the user correct
you.

## 2. Install and configure

**The example project is the source of truth.** Each one at
https://github.com/varar-dev/varar-examples/tree/main/<example-project> is a
complete, minimal project with the dependency versions of the latest release.
Read its README, its build file, its `varar.config.json`, and any test-runner
glue it has (a JUnit suite class, a `spec/varar_spec.rb`, a `test_varar.py`, a
`*_test.go`, …), and mirror exactly that wiring into this project. Use
`gh api repos/varar-dev/varar-examples/contents/<example-project>/<path>` or
fetch `https://raw.githubusercontent.com/varar-dev/varar-examples/main/<example-project>/<path>`.

**If the `varar` MCP tools are available, call `init`.** It writes the config,
a first oath with its step definition, and the test-framework wiring, for the
target you name (the example project's name, such as `python-pytest`). Leave
the target out and it detects one; if it answers that more than one fits, ask
the user. Call it with `dry_run: true` first and tell the user what it will
write. It never overwrites a file. Then:

- run the `commands` it returns, in order: they add the Varar dependency and
  run the tests;
- for each file under `manual`, make the edit the report spells out. Those are
  files `init` would not change because their shape was not one it knows.

Without the MCP tools, do it by hand. Add the dependency the example project
uses, then create the files:

| Language | Install | Run |
| --- | --- | --- |
| TypeScript | `pnpm add -D @varar/varar @varar/vitest vitest` (or npm/yarn) | `pnpm vitest run` |
| Python | `uv add --dev pytest-varar` (or pip/poetry) | `uv run pytest` |
| Ruby | `bundle add varar-rspec` (Minitest: `varar-minitest`) | `bundle exec rspec` / `bundle exec rake test` |
| Java | the `dev.varar:junit` test dependency in `pom.xml` / `build.gradle` | `mvn test` / `./gradlew test` |
| Kotlin | the `dev.varar` test dependency (JUnit or Kotest) in `build.gradle.kts` | `./gradlew test` |
| Rust | `cargo add varar-cargotest --dev` | `cargo test` |
| C# | `dotnet add package Varar.TestAdapter` | `dotnet test` |
| Go | `go get github.com/varar-dev/varar/go` | `go test` |
| Dart | `dart pub add dev:varar dev:varar_test` (Flutter: `flutter pub add`) | `dart test` / `flutter test` |

For TypeScript, the files are `varar.config.json` and a `vitest.config.ts`
that adds the plugin and the reporter. If the project already has a vitest
config, add these to it rather than replacing it:

```ts
import vararPlugin from '@varar/vitest'
import { VararResultsReporter } from '@varar/vitest/reporter'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vararPlugin()],
  test: {
    reporters: ['default', new VararResultsReporter()],
  },
})
```

The plugin replaces vitest's `include`. In a project that also has unit tests,
give the oaths a vitest project of their own, as
https://varar.dev/how-to/run-with-vitest/ shows. Step files are ES modules, so
`package.json` needs `"type": "module"`: add it when the field is absent, and
ask before changing a `type` the project already chose. Add `.varar/` to
`.gitignore` when the project has one.

Use the project's own package manager when it has one (npm, yarn, poetry,
Gradle rather than Maven). For a version, take the one in the example project:
it is the latest release.

The configuration every port shares — oaths in `varar/`, steps at the
language's conventional place (copy the `steps` glob from the example project):

```json
{
  "docs": { "include": ["varar/**/*.md"], "exclude": [] },
  "steps": ["<the example project's steps glob>"]
}
```

Also add `varar.lock merge=union` to `.gitattributes` (`init` does this
itself), so two branches' drift baselines merge line by line.

## 3. A first oath, passing then failing

If `init` didn't write one, create `varar/deep-thought.md`:

```markdown
# Deep Thought

You're really not going to like it.

The answer to the great question of life, the universe and everything is 42.

It was a tough assignment.
```

and the steps file the example project has for it, a sensor on
`life, the universe and everything is {int}` that returns `42`.

Run the project's test command. One example should pass. If it doesn't run at
all, compare the wiring with the example project again before changing
anything else.

Then show the user that it is a real test: change the sensor's `42` to `43`,
run again, and point out that the failure names the `42` in the Markdown. Put
it back. Never trust a test you haven't seen fail.

`varar.lock` now exists. Tell the user to commit it.

## 4. The editor

Ask before installing anything.

- **VS Code or Cursor** (a `.vscode/` or `.cursor/` directory, or the user says
  so): add `"varar.varar"` to `recommendations` in `.vscode/extensions.json`
  (create it if needed; Cursor reads it too). Then offer to install it now with
  `code --install-extension varar.varar` or `cursor --install-extension
  varar.varar`. Cursor installs from Open VSX, where the extension is
  published as well.
- **Other editors:** the language server is `npx -y -p @varar/server varar-lsp
  --stdio`, for Markdown files. Point the user at
  https://varar.dev/reference/editor-support/.

**The agent itself.** In Claude Code with the Varar plugin, the language server
and the `varar` MCP tools are already running. Offer to share the plugin with
everyone who works in the project, and to keep it current, by merging this into
the project's `.claude/settings.json` (create it if needed, keep what is there):

```json
{
  "extraKnownMarketplaces": {
    "varar": {
      "source": { "source": "github", "repo": "varar-dev/varar" },
      "autoUpdate": true
    }
  },
  "enabledPlugins": { "varar@varar": true }
}
```

Tell the user what it does: a teammate who trusts the project gets the Varar
marketplace registered, and new releases of the plugin arrive on their own.
Each teammate still installs it once, with
`claude plugin install varar@varar --scope project`. Put that command in the
project's README or contributing guide.

Any other coding agent (Codex,
OpenCode, Cursor, Gemini CLI, Copilot, …) benefits from the same: offer to add
the MCP server, `npx -y -p @varar/server varar-mcp`, to its configuration, and, where it
supports language servers, `varar-lsp` for Markdown. The per-agent snippets are
at https://varar.dev/how-to/connect-a-coding-agent/.

## 5. The project's Varar style

The `varar` skill defers to a `## Varar style` section in `AGENTS.md` or
`CLAUDE.md` on matters of taste. Offer to add one. Ask the user rather than
inventing preferences, and keep it short. Good things to settle:

- the people, roles or personas the oaths speak about;
- whether sentences open with the subject (and so expressions start with a verb
  or with a `The/the` alternation);
- how tables are used: per example, or header-bound rows;
- where shared setup lives (`varar/shared/…`) and how deep references may go;
- the test command an agent should run.

Example:

```markdown
## Varar style

- Oaths speak about Maya (a buyer) and Ben (a seller), never "the user".
- Expressions start with a verb; the sentence supplies the subject.
- Shared setup lives in `varar/shared/` and is referenced, one level deep.
- Run the oaths with `pnpm vitest run varar`.
```

## 6. Wrap up

Summarise what you changed, file by file, and the commands to run the oaths and
to accept deliberate drift (`VARAR_UPDATE=1 <test command>`). Suggest a first
real oath for a feature the user is about to build: the oath is written before
the code.

In a project that already has code and tests, offer the `varar-analyze` skill
next: it interviews the user about the rules the code is meant to follow and
writes the first oaths from the answers.
