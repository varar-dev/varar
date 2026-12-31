# Changelog

All notable changes are documented here, following
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are
lockstep across every port: one `vX.Y.Z` git tag releases npm, PyPI,
Maven Central, the VS Code Marketplace, and Open VSX together.

This file is generated from conventional commit messages by
[git-cliff](https://git-cliff.org) — do not edit it by hand. It is written at
release time by `make prepare`; preview the next release with `make changelog`.

## [0.11.0] - 2026-12-31

### TypeScript (npm)

- ⚠️ **Breaking:** **lsp:** The MCP server ships in @varar/lsp as `varar-mcp`, and @varar/cli is removed
  @varar/cli is no longer published. Start the MCP server with `npx -y -p @varar/lsp varar-mcp`. `varar lint`, `varar init`, `varar rename` and `varar group add` are gone: rename and group-add are MCP tools and editor commands; diagnostics come from the language server and the MCP `diagnostics` tool.
- ⚠️ **Breaking:** **server:** @varar/lsp is renamed @varar/server
  install @varar/server instead of @varar/lsp. The bins keep their names: `varar-lsp` and `varar-mcp`.
- ⚠️ **Breaking:** **core:** A mismatched cell has two typed sides, and an image's actual side is a file
  @varar/core exports CellMismatch, Side, Difference and FileContent instead of CellDiff. Read a cell's display text as cell.expected.text and cell.actual.text, its compared values as .value, and its name as cell.label; DOC_STRING_COLUMN is DOC_STRING_LABEL. compareRow, compareTable and compareParams return only the cells that differ.
- Added: **server:** `init` sets Varar up in a project of any port, from the MCP server and the editor
- Added: **server:** A step definition no sentence matches is reported as `orphan-step`
- Added: **server:** The language server publishes a host's own diagnostics with its own
- Added: **server:** The MCP `add_to_lock` tool records a paragraph in varar.lock before a step matches it
- Added: **server:** The MCP `list_prose` tool lists the paragraphs of each oath that match no step
- Added: **server:** The MCP `draft_step` tool drafts the step definition for a sentence
- Added: **server:** An example in which no step is a sensor is reported as `example-without-sensor`
- Added: **server:** Semantic tokens say whether a value belongs to a stimulus or a sensor, and cover table cells
- Added: An image after a sensor is compared with what it returns, by a comparator the project registers
- Added: An image block's target must be a file relative to the oath
- Added: An image block's target must be inside the workspace
- Added: An image outside the project names varar.config.json as the boundary
- Added: A mismatched cell can be accepted from the editor or the MCP server
- Added: **server:** A drafted step is a sensor when its sentence is the last of its example, a stimulus otherwise, and holds that role alone
- Fixed: Published packages include the TypeScript sources their sourcemaps point to

### Python (PyPI)

- ⚠️ **Breaking:** **runner:** The `varar init` command is removed
  `varar init` is gone from the Python packages. Set a project up with the `init` tool of the MCP server in @varar/server.
- ⚠️ **Breaking:** An image after a sensor is compared with what it returns, by a comparator the project registers
  varar_core exports CellMismatch, Side, Difference and FileContent instead of CellDiff. Read a cell's display text as cell.expected.text and cell.actual.text, its compared values as .value, and its name as cell.label; DOC_STRING_COLUMN is DOC_STRING_LABEL. compare_row, compare_table and compare_params return only the cells that differ.
- Added: The run result says what text would make a mismatched cell pass

### Java & Kotlin (Maven Central)

- ⚠️ **Breaking:** An image after a sensor is compared with what it returns, by a comparator the project registers
  `dev.varar.core.CellDiff` is no longer the record of one compared cell. `compareRow`, `compareTable`, `ParamDiff.compareParams` and `DocStringDiff.compareDocString` answer only the cells that differ, as `CellMismatch(label, span, expected, actual, difference)`, where each side is a `Side(value, text, fallback)`; `CellMismatchException.cells()` is a `List<CellMismatch>`, and `DocStringDiff.DOC_STRING_COLUMN` is `DOC_STRING_LABEL`. A paragraph that is only an image used to be a paragraph: it is now an `Ast.Image` that attaches to the step before it. `Registry`, `Plan.PlannedStep`, `Execute.ExecutePorts`, `Execute.StateContexts`, `Result.CellFailure` and `Steps.Bound` each gained a component; the shorter constructors remain.
- ⚠️ **Breaking:** The orphan attachment interface is Ast.Attachment, not Ast.TableOrFence
  `dev.varar.core.Ast.TableOrFence` is now `dev.varar.core.Ast.Attachment`.
- Added: The run result says what text would make a mismatched cell pass
- Fixed: **varar:** A release error suppressed at any depth is reported, not only one level down

### Ruby (RubyGems)

- ⚠️ **Breaking:** **runner:** The `varar init` command is removed
  `varar init` is gone from the Ruby gems. Set a project up with the `init` tool of the MCP server in @varar/server.
- ⚠️ **Breaking:** An image after a sensor is compared with what it returns, by a comparator the project registers
  Varar::Core has CellMismatch, Side, Difference and FileContent instead of CellDiff. Read a cell's display text as cell.expected.text and cell.actual.text, its compared values as .value, and its name as cell.label; DOC_STRING_COLUMN is DOC_STRING_LABEL. compare_row, compare_table and compare_params return only the cells that differ.
- Added: The run result says what text would make a mismatched cell pass

### Rust (crates.io)

- ⚠️ **Breaking:** An image after a sensor is compared with what it returns, by a comparator the project registers
  `varar_core::cell_diff::CellDiff` is replaced by
`CellMismatch` (`label`, `span`, two `Side`s with `value` and `text`, and an
optional `difference`), and `compare_row`, `compare_table` and
`compare_params` answer the mismatched cells only. `DOC_STRING_COLUMN` is
`DOC_STRING_LABEL`. `ExecutePorts` has a `resolve_image` field,
- ⚠️ **Breaking:** The orphan attachment enum is Attachment, not TableOrFence
  `varar_core::ast::TableOrFence` is now `varar_core::ast::Attachment`.
- Added: The run result says what text would make a mismatched cell pass
- Fixed: A state a stimulus replaced is dropped when the example ends, where its drop sees the failure
- Fixed: A parameter rendered without a format is marked as a fallback, whatever its type

### C# / .NET (NuGet)

- ⚠️ **Breaking:** An image after a sensor is compared with what it returns, by a comparator the project registers
  Varar.Core exports CellMismatch, Side, Difference and FileContent instead of CellDiff. Read a cell's display text as cell.Expected.Text and cell.Actual.Text, its compared values as .Value, and its name as cell.Label; DocStringDiffs.DocStringColumn is DocStringLabel. CompareRow, CompareTable and CompareParams return only the cells that differ, so there is no Ok to filter on.
- Added: The run result says what text would make a mismatched cell pass
- Fixed: An image block that is no file in the project fails its step before the state is made

### Dart (pub.dev)

- Added: Run your Markdown oaths as Dart and Flutter tests with `dart pub add dev:varar dev:varar_test`

### VS Code extension (Marketplace & Open VSX)

- Added: A value captured by a step is outlined, dashed for a stimulus and solid for a sensor
- Added: Generate Step Definition asks whether the step is a stimulus or a sensor, with the likely one first

### Coding agents (Claude Code plugin, skills)

- Added: The skill tells an agent when to accept a mismatch, and with which tool

### Specification (all ports)

- ⚠️ **Breaking:** An oath in which no sentence matches a step fails with `oath-without-examples`
  an oath with no example now fails the run in every port (vitest already failed such a file with "No test suite found"). Write its steps, or leave the file out of the `docs` globs in varar.config.json. Accepting drift on an oath's last example leaves it failing for this reason.
- ⚠️ **Breaking:** A step expression can wrap across lines: a soft line break inside a paragraph reads as a space
  lines of a paragraph that each held a step without ending in `.`, `!` or `?` are now one sentence. Their steps still match, but a parameter that matched to the end of its line (an anonymous `{}` or a greedy custom type) can now run on into the next line: end such a line with `.` or a backslash. A paragraph whose wrapped prose now contains a step expression becomes an example: the run that records the baseline names it, so read it before accepting.
- ⚠️ **Breaking:** A matching paragraph is an example of its own
  an example written as several paragraphs with only blank
lines between them now runs as several examples. Join the paragraphs into
one, or write the steps as a list.
- Added: A tag comment above a heading whose section has no example is an error
- Added: `diagnostics` in varar.config.json sets `example-without-sensor` to off, warn or error
- Fixed: Every port matches step expressions with cucumber-expressions 20.3.0 (#241)

## [0.10.1] - 2026-12-08

### TypeScript (npm)

- Fixed: **lsp:** The editor, `varar rename` and the MCP tools find Java and Kotlin step definitions listed by class name or package wildcard
- Fixed: **lsp:** @varar/lsp and @varar/cli install in seconds instead of a minute, so the agent plugin's MCP server starts before Claude Code's connect timeout
- Fixed: **vitest:** @varar/vitest no longer installs the 38 MB tree-sitter-typescript package, only the two grammar files it reads

## [0.10.0] - 2026-12-07

### TypeScript (npm)

- Added: **cli:** Varar mcp tells the agent when a newer Varar is released
- Added: **varar:** Param() declares a parameter type once, and .param(definition) types it in every step file that uses it
- Added: Add an example to a group's selection file from the editor, `varar group add` or the add_to_group MCP tool

### Python (PyPI)

- Fixed: **runner:** A docs or group glob ending in ** finds its oaths on Python 3.12

### Java & Kotlin (Maven Central)

- Fixed: **kotest:** Examples outside the VARAR_GROUP group are skipped with a reason

### Rust (crates.io)

- ⚠️ **Breaking:** Define_parameter_type rejects a duplicate or built-in name, and Steps::from_registry is gone
  varar_core::registry::define_parameter_type and define_parameter_type_with_format return a Result — add ? or .unwrap(). Steps::from_registry and varar_core::registry::extend_registry are removed: register every step file on one builder, re-typed per file with Steps::with_state, and call into_registry once.
- Fixed: {float}, {double}, {byte}, {short}, {long}, {biginteger}, {bigdecimal} and {} exist, as in every other port
- Fixed: **cargotest:** An example outside VARAR_GROUP never passes under --ignored, and a name filter leaves it out of the run record

### C# / .NET (NuGet)

- Fixed: {byte}, {short}, {long}, {biginteger} and {bigdecimal} exist, as in every other port

### Go (Go modules)

- ⚠️ **Breaking:** DefineParameterType rejects a duplicate or built-in name, and FromRegistry is gone
  core.DefineParameterType and core.DefineParameterTypeWithFormat return (Registry, error). varar.FromRegistry is removed: register every step file on one builder, using varar.Rebind for step files with another state type. core.BuildRegistry drops its base argument: BuildRegistry(parameterTypes, steps).
- Fixed: {float}, {double}, {byte}, {short}, {long}, {biginteger}, {bigdecimal} and {} work as in every other port

### Coding agents (Claude Code plugin, skills)

- Added: Varar-analyze skill finds the first oaths in an existing codebase
- Added: Varar-setup offers to share the plugin with the project and keep it updated
- Added: Skills route rule questions to the person who owns them, and varar-analyze covers prototypes
- Added: The varar skill knows tag comments, groups, VARAR_GROUP and releasing a state's resources

### Specification (all ports)

- ⚠️ **Breaking:** A parameter type declared in one step file is usable in every step file, in any order
  In Java, Kotlin, C#, Rust and Go a bad declaration (an undeclared or duplicate parameter type, a duplicate step) is now reported when the registry is built, after every step file has registered, not at the param/stimulus/sensor call, and its message and exception type changed (IllegalArgumentException in Java, InvalidOperationException in C#). The wording of these errors changed in every port. Java: Steps.Bound now holds uncompiled declarations (registry() is a method) and step classes are combined with Steps.merge. Rust: RegistryError has a new DuplicateParameterType variant and varar_core::conformance::run_conformance takes a per-step-file context factory. Go and Rust now reject a parameter type declared twice or under a built-in name.
- ⚠️ **Breaking:** A state factory's resources are released when the example ends, the language's own way
  run-result files are now version 3; a consumer that reads them must accept version 3 and an example that is `failed` with only `releaseFailures`. A factory that throws now fails the step that needed its state instead of escaping the example.
- ⚠️ **Breaking:** An HTML comment of @name tokens tags the oath, section or example after it
  a line starting with `<!--` no longer belongs to the paragraph around it. An example whose paragraph contained such a line gets a new key: accept the drift once with `VARAR_UPDATE=1`.
- Added: Varar.config.json declares groups, each selecting examples by glob, selection file or tag
- Added: VARAR_GROUP runs only the examples of one group, and reports the rest as skipped

## [0.9.1] - 2026-12-04

### TypeScript (npm)

- Added: **lsp:** Any LSP client can rename a step, and every sentence follows
- Added: **cli:** `varar rename <old> <new>` renames a step expression and rewrites every sentence it matches
- Added: **cli:** `varar mcp` serves coding agents the steps, the oaths' problems and safe step renames over MCP
- Added: **cli:** `varar mcp` finds the project from --root or CLAUDE_PROJECT_DIR when started elsewhere
- Added: **cli:** `varar mcp` tools say when a project has no varar.config.json instead of answering empty
- Fixed: **cli:** `varar lint --json <glob>` lints only the glob instead of taking it as the value of --json

### Go (Go modules)

- Fixed: A stimulus that returns nothing leaves the state unchanged, as in every other port

### VS Code extension (Marketplace & Open VSX)

- Added: Step definitions and parameter types in Dart step files are recognised
- Fixed: Ruby, Rust, C# and Go step files get hover, go-to-definition and rename while you edit them
- Fixed: Dart step files activate the extension and stay in sync while you edit them

### Coding agents (Claude Code plugin, skills)

- Added: A Claude Code plugin sets Varar up and gives Claude the language server, MCP tools and an oath-writing skill
- Added: The Varar skills install into Codex, OpenCode, Cursor, Copilot, Gemini CLI and Pi with `npx skills add varar-dev/varar`
- Added: The varar skill asks whether behaviour deserves an oath, for the why behind it, and for steps without conditionals
- Added: Varar setup recognises Dart and Flutter projects, and says their packages aren't on pub.dev yet

### Specification (all ports)

- Fixed: An ambiguous step or a broken reference fails the run in every test framework, as one varar:diagnostic:<code> test
- Fixed: A stimulus that returns something other than a state fails with ReturnShapeError in C# and Go too
- Performance: Drift detection stays fast on oaths with hundreds of examples

## [0.9.0] - 2026-12-02

### TypeScript (npm)

- Added: **cli:** Varar init adds varar.lock.json to .prettierignore
- Added: **cli:** Varar lint warns about a sentence that would match a step but for its capital first letter
- Fixed: **vitest:** A step file outside the steps globs fails with an error naming it, not as a stale transform
- Fixed: **vitest:** A step-file edit no longer keeps failing as a stale oath transform until vitest's cache is cleared
- Fixed: **vitest:** VARAR_UPDATE accepts drift even when a pool runs the oaths in a sandbox
- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size
- Performance: **vitest:** Step files are scanned once per run, not once per oath

### Python (PyPI)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size

### Java & Kotlin (Maven Central)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size

### Ruby (RubyGems)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size

### Rust (crates.io)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size
- Performance: **cargotest:** An oath is planned once per test thread, not once per example

### C# / .NET (NuGet)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size

### Go (Go modules)

- Performance: **core:** Loading long oaths against many step definitions takes time proportional to their size

### VS Code extension (Marketplace & Open VSX)

- Added: A near-miss warning with a quick-fix that lets the sentence open with the step
- Added: A step rename warns before it turns sentences of explanation into examples
- Fixed: Renaming a step no longer writes optional-group notation into documents

### Specification (all ports)

- ⚠️ **Breaking:** Tests are named after their heading, and the drift baseline is varar.lock, one paragraph per line
  Test names change in every adapter. Each example is now named after the heading above it (`Withdrawals`, or `Withdrawals › I deposit 100` when several examples share it) instead of its whole first paragraph, and adapters that named tests after the innermost heading with `[n]`/`_n` suffixes (go test, cargo test, vstest, pytest, unittest, Minitest) now use the same names. Update `go test -run` patterns and pytest node ids that select by name; CI histories keyed by test name start fresh. The drift baseline file is now `varar.lock`: run your suite once (no flags needed) to migrate — it reads `varar.lock.json`, writes `varar.lock` and deletes the old file — then commit both changes, and add `varar.lock merge=union` to `.gitattributes`. Drift reconciliation APIs (`reconcileDrift`, `reconcile_drift`, `ReconcileDrift`) no longer take the oath source.
- ⚠️ **Breaking:** A whole-table sensor that returns records checks only the columns it returns
  A sensor that returns a record with a key that is not a column of its table — extra data next to the computed columns, whether from a whole-table sensor or a header-bound row — now fails with `unknown column "<key>"` instead of the key being ignored; remove the key. A record with no column of the table at all (an empty object) now fails too. A whole-table record that leaves a column out no longer fails with `missing column`: that column is simply not checked.
- Added: The runner names each paragraph that became an example when it rewrites varar.lock
- Fixed: A failing sensor in a referenced section quotes that section's text, not the running oath's
- Fixed: Moving setup into a section the example references is no longer reported as drift

## [0.8.1] - 2026-09-14

### TypeScript (npm)

- Added: Reuse setup between examples by linking to a section
- Added: A step spliced in from another oath keeps that oath's identity
- Fixed: A failure inside a referenced section lands in the document it was written in
- Fixed: **vitest:** Referenced-document hashes are attached once per collection, not carried over

### Python (PyPI)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in

### Java & Kotlin (Maven Central)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in
- Fixed: **junit:** Referenced oath sources are read once per file, not once per example

### Ruby (RubyGems)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in

### Rust (crates.io)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in

### C# / .NET (NuGet)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in

### Go (Go modules)

- Added: Reuse setup between examples by linking to a section
- Fixed: A failure inside a referenced section lands in the document it was written in

### VS Code extension (Marketplace & Open VSX)

- Added: Go-to-definition and hover on a reference block
- Fixed: The language server writes edits through in order
- Fixed: A spliced step is highlighted in the oath it was written in
- Fixed: A changed run result republishes every document it speaks for
- Performance: The language server reindexes once per typing burst, not per keystroke

### Specification (all ports)

- Added: A reference whose anchor names two headings fails the run as ambiguous-anchor
- Fixed: An oath's doc.path is its workspace-relative POSIX path in every port
- Fixed: An example a reference block opens is placed at the reference block, under its own headings
- Fixed: A reference to an oath above the workspace root keeps its leading ../

## [0.8.0] - 2026-09-07

### TypeScript (npm)

- ⚠️ **Breaking:** **cli:** Varar run is gone — oaths run through your own test runner
  `varar run` has been removed. Run oaths with your test runner
instead — `pnpm vitest run`, and `VARAR_UPDATE=1 pnpm vitest run` to accept
drift and re-record varar.lock.json. `varar init` scaffolds the vitest wiring
for you. `renderFailure` is no longer exported from @varar/runner.
- Added: **cli:** Varar init scaffolds oaths into varar/ and steps into src/varar/
- Added: **core:** A failure records the failing step's span, so editors underline the step and not its whole line
- Added: **cli:** Varar run --json prints the run as machine-readable results
- Added: **vitest:** The reporter records varar.lock.json, so vitest no longer needs `varar run`
- Added: **cli:** Varar init scaffolds the test-runner config, so one command leaves a runnable project
- Fixed: Examples/typescript-vitest commits pnpm-workspace.yaml so its suite runs anywhere
- Fixed: **language:** @varar/language no longer installs the TypeScript compiler
- Fixed: **cli:** Varar lint checks oaths against the step definitions they bind to
- Fixed: **vitest:** The vitest sample writes run records, and the reporter orders them
- Fixed: **cli:** Varar run writes the run record every other port's runner writes

### Python (PyPI)

- Added: **runner:** Varar init scaffolds oaths into varar/ and steps into tests/varar/
- Added: **config:** Parse_varar_config validates config text without a file
- Added: Pytest and unittest write run results, so editors show Python failures
- Fixed: **runner:** Varar init scaffolds the Deep Thought example, matching the TypeScript CLI
- Fixed: **runner:** List run-record examples in document order

### Java & Kotlin (Maven Central)

- Added: **junit:** Steps entries support package wildcards — ["varar.*"] loads every step class in the package
- Added: JUnit and Kotest write run results, so editors show JVM failures
- Fixed: Gradle samples re-run the suite when an oath or the baseline changes

### Ruby (RubyGems)

- Added: **runner:** Varar init scaffolds oaths into varar/ and steps into spec/varar/ or test/varar/
- Added: **config:** Parse_var_config validates config text without a file
- Added: RSpec and Minitest write run results, so editors show Ruby failures
- Fixed: **runner:** Varar init scaffolds the Deep Thought example, matching the TypeScript CLI
- Fixed: **runner:** List run-record examples in document order

### Rust (crates.io)

- Added: **config:** Parse_var_config validates config text without a file
- Added: Cargo test writes run results, so editors show Rust failures
- Fixed: Skip scanning dirs that can't match
- Fixed: **runner:** Stop discovery pruning subtrees that can still hold oaths
- Fixed: **runner:** List run-record examples in document order

### C# / .NET (NuGet)

- Fixed: **vstest:** Dotnet test enforces the drift gate — a paragraph that stopped matching fails the run

### Go (Go modules)

- Added: **config:** ParseVarConfig validates config text without a file

### VS Code extension (Marketplace & Open VSX)

- Added: Publish the extension to the VS Code Marketplace
- Fixed: Lower the extension's VS Code floor to 1.91 so it installs on Cursor

### Specification (all ports)

- ⚠️ **Breaking:** The spec concept is renamed to oath — varar.lock.json is now version 2 with an "oaths" key
  varar.lock.json is now `{"version": 2, "oaths": {...}}` —
delete the old lock file and re-run with the update flag (`varar run
--update` / `VARAR_UPDATE=1`) to regenerate it; version-1 files no longer
parse. Renamed APIs in every port (per-language casing): SpecBaseline →
OathBaseline, SpecResults → OathResults, deriveSpecBaseline →
deriveOathBaseline, findSpecs/matchSpec/planSpec →
findOaths/matchOath/planOath. The JUnit engine's UniqueId segment type is
now "oath" (was "spec") and the VSTest property Varar.SpecPath is now
Varar.OathPath. The scaffolded JVM suite class is RunOathsTest, the Go
example test is TestOaths in oaths_test.go, and the Rust example harness
is tests/oaths.rs.
- ⚠️ **Breaking:** Drop the redundant Var prefix from every identifier and key
  every Var-prefixed public identifier is renamed. Types:
VarDoc -> Doc, VarConfig -> Config (C#: the reader is ConfigFile, the record
ParsedConfig), VarLock -> LockFile, VarGlobs -> Globs, VarConfigException ->
ConfigException, VarDocArtifact -> DocArtifact, VarSpec -> OathSpec. Functions
(per-language casing): parseVarLock -> parseLockFile, stringifyVarLock ->
stringifyLockFile, pruneVarLock -> pruneLockFile, parseVarConfig -> parseConfig,
loadVarConfig/read_var_config/ReadVarConfig -> loadConfig/read_config/ReadConfig,
isVarDoc -> isDoc, toVarDocArtifact -> toDocArtifact. Go value conversion:
DecodeVarValue/EncodeVarValue -> DecodeValue/EncodeValue. The ExecutionPlan
field varDoc/var_doc is now doc. JUnit configuration parameters var.config.root
and var.acceptDrift are now varar.config.root and varar.acceptDrift. Run results
move from .var/ to .varar/ — update your .gitignore. Vitest task meta varResult
is now vararResult. Generated test names var:drift:/var:diagnostic: are now
- ⚠️ **Breaking:** Rename varPath to oathPath
  `@varar/language`'s `WorkspaceMatch.varPath` and
`WorkspaceDiagnostic.varPath` are now `oathPath`, and `@varar/vitest`'s
`DiscoverInput.varPath` is now `absPath`.
- Added: A failure records the failing step's span in Python, Java, Kotlin and Rust too
- Added: Ruby, .NET and Go gain the run-result failure payload
- Added: .NET and Go write run results — every port now feeds the language server
- Added: The run-result wire format is pinned across all seven ports
- Fixed: Accepting drift prunes varar.lock.json entries for oaths that no longer exist

## [0.7.0] - 2026-07-23

### TypeScript (npm)

- ⚠️ **Breaking:** Stimulus handlers are typed to return the complete next state, not a partial
  A stimulus handler's return type is now `C | void` instead of
`Partial<C> | void`. The runtime always REPLACED state with what the handler
returned — there was never a merge — so `Partial<C>` type-checked the one thing
the semantics forbid: a return that omits a field silently dropped it while
every later step kept the full `C` type. Returns that were partial now fail to
type-check; spread the current state to keep the rest, e.g.
`(state) => ({ ...state, count: 1 })`.
- ⚠️ **Breaking:** **var-vitest:** Exported names are Varar-prefixed
  @varar/vitest's exports are renamed to match the product name:
VarResultsReporter → VararResultsReporter, VarResultsReporterOptions →
VararResultsReporterOptions, VarVitestPluginOptions → VararVitestPluginOptions,
varVitestPlugin → vararVitestPlugin (the default export, so `import
vararPlugin from '@varar/vitest'` needs no change), collectVarExamples →
collectVararExamples, varTestBody → vararTestBody, isVarSpecId → isVararSpecId.
The old names are gone. `CollectPorts` keeps its name — it carries no product
prefix and is parallel to the same type in the other ports.
- Added: **var-cli:** Varar init makes the project ESM so the scaffolded steps file loads
- Added: **var-cli:** Varar run explains the two reasons Node refuses a step file
- Fixed: Commit the generated pnpm-workspace.yaml in the synced sample
- Fixed: Published packages report their real version in VERSION, not 0.0.0

### Ruby (RubyGems)

- Fixed: Describe the gems as Varar, not Vár

### C# / .NET (NuGet)

- Added: Ship the C# sample in varar-examples

### VS Code extension (Marketplace & Open VSX)

- Fixed: Highlight only the captured value of a step parameter, not its surrounding notation

### Specification (all ports)

- ⚠️ **Breaking:** Steps receive the state your factory made, never frozen or retyped
  State is no longer deep-frozen at runtime, and TypeScript
handlers receive `C` instead of `DeepReadonly<C>`. Mutating state no longer
throws at runtime nor fails to type-check — declare your own state type
`readonly` if you want the compiler to stop you (in Java and Kotlin the
record/data class already does). Evolution is still meant to happen by
returning the next state; the relaxation is what lets state hold live objects
such as a DB client or a page object, which freezing broke and a mapped
readonly type made unassignable to its own declared type.
- ⚠️ **Breaking:** Drift is accepted with VARAR_UPDATE, not VAR_UPDATE
  The environment variable that accepts drift is now
VARAR_UPDATE in every adapter (vitest, the varar CLI, pytest, unittest,
minitest, rspec, junit, kotest, gotest and cargotest); VAR_UPDATE is no longer
recognized. pytest's flag is now --varar-update and the JUnit/Kotest system
property is now varar.update. Set VARAR_UPDATE=1 (or true) where you set
VAR_UPDATE=1 before.
- ⚠️ **Breaking:** A sensor with slots that returns nothing now fails instead of silently passing
  A sensor whose expression has parameters — or a trailing data
table or doc string — must return one value per slot. Returning
undefined/None/null/nil previously skipped the comparison entirely and the
example went green, so a typo in a property access turned an assertion into a
no-op while the document went on claiming something nobody checked. It is now a
ReturnShapeError ("a sensor with N slot(s) must return one value per slot, got
nothing"), in every port. The same applies to a header-bound row step, which
must return its row object.

Zero-slot sensors are unchanged: they must return nothing, and throwing is still
how they fail. Throwing remains a valid way to fail at any slot count — what is
no longer allowed is answering nothing at all when the document asked a
question. Where a greedy {word} capture made the slot awkward to echo back, the
fix is to match the punctuation in the expression ("The result is {word}.") so
the slot holds just the value being compared.

Rust drops the `Asserted` IntoSensor impls, which existed only to opt a slotted
sensor out of the comparison: the type system now rejects at compile time what
the other ports reject at run time.
- ⚠️ **Breaking:** A doc-string mismatch is a cell mismatch
  A doc string is one cell, compared whole, so it no longer has
an error of its own. DocStringMismatchError / DocStringDiff (and the
isDocStringMismatchError guard) are gone from every port; a differing doc string
now throws CellMismatchError carrying a single CellDiff whose column is
"doc string". The run-result payload drops its `doc` field — a doc-string
failure appears in `cells` like any other. Conformance traces lose the
`doc-string-mismatch` failure kind; it is `cell-mismatch` now.

The message is unchanged: expected/actual stay quoted, so a doc string that
differs only by a trailing newline still shows a visible difference where a bare
cell would render none.
- ⚠️ **Breaking:** An inline cell is labelled "cell N", not "arg N"
  A mismatched value captured from a paragraph is now labelled
`cell 1`, `cell 2`, … instead of `arg 1`, `arg 2`. It shows up in the message
(`CellMismatchError: cell 1: expected £2.55 but was £2.60`), in CellDiff.column,
and in the conformance trace. "arg" named the handler's parameter; what differs
is a cell in the document.
- ⚠️ **Breaking:** An example runs until a heading, ---, or a non-matching paragraph (#65)
  Two step-only examples separated by only a blank line now run
as a single shared-state example — separate them with a `---` or a heading, and
keep prose out of the middle of an example (a non-matching paragraph between
steps ends the example). Additionally, Varar no longer runs Gherkin `.feature`
files and the `scannerPlugins` config key has been removed (it is now an
unknown-key error). Migrate `.feature` suites by translating them to Markdown
specs and porting the step definitions.
- Added: Add built-in {emph} parameter type for Markdown emphasis
- Fixed: Sensor return errors name slots and cells consistently

## [0.6.1] - 2026-07-22

### Java & Kotlin (Maven Central)

- ⚠️ **Breaking:** Rename the JUnit TestEngine id from "var" to "varar"
  the JUnit Platform engine id is now `varar`. Update
@IncludeEngines("var") to @IncludeEngines("varar"); anything else selecting the
engine by id (EngineTestKit, --include-engine, IDE run configurations) needs
the same change.

### Rust (crates.io)

- Added: Publish the Rust port to crates.io

## [0.5.2] - 2026-07-21

### TypeScript (npm)

- ⚠️ **Breaking:** Publish the TypeScript port under the @varar npm scope
  npm packages are renamed from the @oselvar scope to @varar.
Update imports: `@oselvar/var` -> `@varar/varar`, `@oselvar/var-vitest` ->
`@varar/vitest`, etc.

### Python (PyPI)

- ⚠️ **Breaking:** Publish the Python port under the varar distribution names
  PyPI distributions are renamed. Install `varar` /
`pytest-varar` instead of `oselvar-var` / `pytest-var`, and import `varar*`
instead of `var*`.

### Java & Kotlin (Maven Central)

- ⚠️ **Breaking:** Publish the JVM port under the dev.varar Maven coordinates
  Maven coordinates change from com.oselvar:var* to
- ⚠️ **Breaking:** Steps.defineState is now Steps.state
  Java's `Steps.defineState(factory)` is now `Steps.state(factory)`
and .NET's `Steps.DefineState(factory)` is now `Steps.State(factory)`. Rename the
call in each step file; there is no other change to the API.
- Fixed: **var-kotlin:** Backtick-escape the `var` keyword in a Kotlin import so ktfmt passes

### Ruby (RubyGems)

- ⚠️ **Breaking:** Publish the Ruby port under the varar gem names
  RubyGems names change from oselvar-var* to varar*; require
paths from 'oselvar/var...' to 'varar...'; and the module namespace from
- ⚠️ **Breaking:** The state factory must be a proc, called fresh per example
  `steps` no longer accepts a Hash or keyword arguments as the
initial state — pass a Proc/lambda instead, e.g. `steps(count: 0)` becomes
`steps(-> { { count: 0 } })`. Omitting the factory entirely, for stateless step
files, is unchanged. Passing a Hash now raises ArgumentError with the rewrite.
- Fixed: Update minitest gemspec dependency to ~> 6.0 and regenerate lockfile
- Fixed: Update minitest to ~> 6.0 in examples/ruby-minitest Gemfile

### Go (Go modules)

- Added: Run your Markdown specs as Go tests with `go get github.com/varar-dev/varar/go`
- Fixed: Keep conformance fixtures out of the published module

### VS Code extension (Marketplace & Open VSX)

- Fixed: Align @types/vscode with the supported VS Code floor

### Specification (all ports)

- ⚠️ **Breaking:** Rename the config/lock files, CLI command, and scaffold to varar
  rename var.config.json -> varar.config.json and
var.lock.json -> varar.lock.json in your project, point "$schema" at
varar.config.schema.json, and invoke the CLI as `varar` instead of `var`.
- ⚠️ **Breaking:** A stimulus returns the complete next state, replacing it
  A stimulus must return the complete next state, not a partial
one. In TypeScript, Python and Ruby a return that omits a field now drops that
field instead of preserving it — spread the current state to keep it, e.g.
`(state) => ({ ...state, count: 1 })`. Returning nothing still leaves state
unchanged, and is now a no-op in Java, Rust and .NET rather than wiping state.
- Added: Step handlers accept up to five captures in every port
- Fixed: Every port words and quotes failure messages identically

## [0.4.2] - 2026-07-08

### Java & Kotlin (Maven Central)

- Fixed: **var-config:** Reject leading-dot JSON numbers and position invalid \u escape errors

## [0.4.1] - 2026-07-08

### TypeScript (npm)

- Added: **var-cli:** Scaffold the Deep Thought example instead of a Given/When/Then greeting

## [0.4.0] - 2026-07-07

### TypeScript (npm)

- Added: **var-core:** Detect spec drift — a paragraph that was an example and now matches zero steps
- Added: **var-core:** Drift re-identifies examples by text similarity, so moving and rewording never false-alarm
- Added: **var-core:** Report drift as a Diagnostic and add a BaselineStore port
- Added: **var-core:** ReconcileDrift orchestrates baseline read → detect → write through the BaselineStore port
- Added: **var-cli:** Var run detects spec drift and gates on it
- Added: **var-vitest:** Read-only drift gate — a spec whose example stopped matching fails the suite
- Fixed: **var:** Resolve a step's source file from bundled, minified stack traces

### Python (PyPI)

- Added: **var-core:** Detect spec drift with a byte-identical var.lock.json baseline
- Added: **var-pytest:** Pytest and unittest gate on spec drift, writing var.lock.json
- Added: **var-runner:** Scaffold a starter project with `var init`

### Java & Kotlin (Maven Central)

- Added: **var-core:** Detect spec drift with a byte-identical var.lock.json baseline
- Added: **var-junit:** The JUnit engine gates on spec drift
- Added: **var-kotest:** Kotest VarSpec gates on spec drift

### Ruby (RubyGems)

- ⚠️ **Breaking:** **var:** Block-based step DSL
  step files no longer destructure `steps` into
`param, stimulus, sensor` and call them with `.call`/`.()`. Move the
registrations into a `steps(...) do … end` block and pass the initial state as
an argument instead of a factory block.
- Added: **var-core:** Scaffold the ruby workspace and port the UTF-16 span layer
- Added: **var-core:** Parse Markdown specs to a var-doc AST with UTF-16 spans
- Added: **var-core:** Register step definitions via cucumber-expressions
- Added: **var-core:** Match steps and build execution plans
- Added: **var-core:** Execute plans and compare returns against the document
- Added: **var-core:** Detect spec drift with a byte-identical var.lock.json baseline
- Added: **var-config:** Read var.config.json
- Added: **var-rspec:** Run Markdown specs as RSpec examples
- Added: **var-runner:** Scaffold a starter project with `var init`

### VS Code extension (Marketplace & Open VSX)

- Added: Drift shows as an editor warning with an "Accept as prose" quick fix
- Added: Recognize Ruby step definitions in the editor
- Fixed: Kotlin parameter types declared with raw-string regexes are now discovered

### Specification (all ports)

- ⚠️ **Breaking:** Custom parameter types pair parse with a format function — mismatches render in the document's notation
  declare a custom parameter type's transform function as
parse (was transformer) in defineState (TypeScript), define_state (Python),
Registrar.defineParameterType (Java) and parameterType (Kotlin).
- ⚠️ **Breaking:** Step matching runs against raw inline text — markup is never stripped
  expressions that relied on emphasis stripping must move
the markers into a parameter type (e.g. regexp /\*[^*]+\*/ with parse
raw.slice(1, -1)); the var-doc artifact's inlineMap field is now
segmentMap.
- ⚠️ **Breaking:** Unify step authoring on steps() → param, stimulus, sensor
  the step-authoring API is renamed and restructured in every
port; `parse` is now a varargs function over the capture groups.

- TypeScript: `const { stimulus, sensor } = defineState(factory, paramTypes)`
  becomes `const { stimulus, sensor } = steps(factory).param(name, regexp, parse?, format?)`.
  Chain `.param()` before destructuring to keep custom-param handler-arg
  inference.
- Python: `stimulus, sensor = define_state(factory, param_types=...)` becomes
  `param, stimulus, sensor = steps(factory)`, then
  `param(name, regexp, parse=None, format=None)`.
- Java: `registrar.defineState(factory)` becomes `registrar.steps(factory)`,
  and `registrar.defineParameterType(...)` becomes `s.param(name, Pattern, parse?, format?)`
  on the returned binder (`parse` is a `String...` varargs SAM; a
  two-argument `param(name, Pattern)` gives identity parse).
- Kotlin: top-level `defineState { ... }` becomes `steps { ... }`, and
  `parameterType(...)` becomes `param(...)`.
- Added: The state factory argument to defineState/define_state is now optional — step files with pure steps can omit it

## [0.3.1] - 2026-07-06

### Python (PyPI)

- Added: **var-unittest:** Run Markdown specs as unittest tests — generate_tests(globals()) in one test module is the entire integration
- Fixed: **var-runner:** Symlinked specs match the docs globs by their apparent path

### Java & Kotlin (Maven Central)

- Fixed: **var-junit:** Symlinked specs are discovered, and docs globs resolve against var.config.root

## [0.3.0] - 2026-07-04

### TypeScript (npm)

- Added: **var-vitest:** Cell and doc string mismatches render vitest's expected/received diff in the terminal and VS Code peek view
- Added: Cell mismatches diff the authored line against the actual values and anchor editors at the first failing cell
- Added: **var-vitest:** Cell mismatch diffs show only the differing values, not the whole step text

### Specification (all ports)

- ⚠️ **Breaking:** Sensors return a single parameter, table or doc string bare — positional arrays only for two or more values
  sensors no longer wrap a single comparison value in an
array/list/tuple. When a step has exactly one comparison slot (one
expression parameter, or just a trailing table/doc string), return the
value itself: `return total`, not `return [total]`. Keep the positional
array only when there are two or more slots. A sensor with no slots must
return nothing — returning a value now raises ReturnShapeError (throw to
fail instead). Single-slot returns are never read as positional arrays,
so a custom parameter type transforming to an array is deep-compared
as-is.
- ⚠️ **Breaking:** Context and action merge into a single stimulus step kind — defineState returns { stimulus, sensor }
  the context and action step kinds are gone; register
both kinds of step with stimulus instead (TS/Kotlin `stimulus(...)`,
Python `@stimulus(...)`, Java `s.stimulus(...)`). Behaviour is
unchanged — a stimulus evolves state exactly as context/action did, and
sensors are untouched. The arrange/act (given/when) concepts remain
useful narration in your Markdown, but they share one mechanism.
Snippet generation now infers stimulus for any step with steps after it
and sensor for the last one, and generated snippets offer the other
role as a single commented alternative.
- Added: Conformance pins each failure's anchor span, so a mismatch points at its first failing cell in every port

## [0.2.0] - 2026-07-03

### TypeScript (npm)

- ⚠️ **Breaking:** **var-lsp:** Var/stepGlobs reports each step glob's language
  the `var/stepGlobs` custom request now returns
`ReadonlyArray<StepGlob>` (`{ glob, language? }`) instead of
`ReadonlyArray<string>`; clients should filter globs by the `language`
field rather than classifying file paths themselves.
- ⚠️ **Breaking:** Packages no longer re-export other packages' APIs
  import VarConfig, loadVarConfig (was readVarConfig) and
findFiles (was findSpecs) from @oselvar/var-config; VarDoc and
resolveScannerPlugins from @oselvar/var-core; StepDef from
@oselvar/var-language. @oselvar/var-vitest/runtime's collectVarExamples
now takes scanner-plugin names (strings) instead of resolved plugin
instances.
- Fixed: **var-vitest:** Generated modules import runtime helpers from @oselvar/var-vitest/runtime
- Fixed: **var-cli:** Installing @oselvar/var-cli no longer pulls in @oselvar/var

### Python (PyPI)

- ⚠️ **Breaking:** **var-runner:** Var_runner no longer re-exports var_config's API
  import VarConfig and read_var_config from var_config
instead of var_runner.

## [0.1.0]

### Added

- First public release of var: Markdown-native BDD for TypeScript (npm), Python (PyPI), and Java/Kotlin (Maven Central), plus the Varar VS Code extension (Marketplace and Open VSX).

