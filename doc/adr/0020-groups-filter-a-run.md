# ADR 0020 — Groups filter a run; `VARAR_GROUP` picks one

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, selection, config, parsing, run-result, cross-language
- **Amends:** [ADR 0012](0012-example-delimiters.md) (an HTML comment is no
  longer prose), [ADR 0014](0014-run-results-are-a-cross-port-contract.md)
  (the run result gains `group` and `skipped`)

## Context

The same oaths are worth running at several levels: against the domain directly,
through an HTTP API, through a browser, against an in-memory store and against a
real database. Three or four levels in one project is not unusual. Doing so takes
two independent mechanisms:

1. **Assembly** — which driver the steps talk to. The steps call the system
   through an interface, and the per-example state factory hands them one
   implementation of it. This needs nothing from Varar: the factory reads an
   environment variable. It works today in every port. No example or website
   page shows it.
2. **Filtering** — which examples run in a given assembly. The slow levels can't
   afford every example, and some examples only make sense at one level.

Varar has no answer to filtering beyond `docs.include`/`exclude`, which selects
whole files. Cucumber users do it with tags plus a profile, and the first one
who asked how to do it in Varar could not tell from the examples that it was
possible at all. The risk he named is real: a tool whose examples only ever run
at one level gets taken for a tool for that level.

Two constraints shape the answer:

- **Tags were left out of v1 on purpose.** A tag is markup that only the test
  runner reads, and it brings an expression language and tag sprawl with it. If
  tags come back, they should be invisible in the rendered document and should
  not be the only way to select.
- **We don't know which mechanism works best.** So the design is one seam with
  several mechanisms behind it, and user feedback decides which ones stay.

A fact about the current parser matters here. An HTML comment is parsed as a
**paragraph**. On its own it matches nothing, so by ADR 0012 it is prose and
ends the open example. On the line directly above a step paragraph it is glued
into that paragraph, and so into the example's key and its `varar.lock` line.
CommonMark treats both as an HTML block that ends on the line holding `-->`.

## Decision

### Vocabulary

- A **group** is a named set of examples, declared in the config. It is the
  thing users name, configure and talk about.
- **Filtering** is what a group does to a run: with a group picked, only its
  examples run. The docs introduce groups with this word ("a group filters a
  run down to the examples that …"), because it is the word people arrive with.
- A **selector** is how a group is defined: by glob, by file or by tag.

"Filter" is not the name of the feature, the config key or the variable. In
vitest, pytest and `go test` a filter is a pattern over test names, so
`VARAR_FILTER=browser` would read as "tests whose name contains browser".

### 1. A group is a named selection, declared in the config

`varar.config.json` gains `groups`: a map from group name to one **selector**.

```json
"groups": {
  "sql":     { "select": "glob", "include": ["varar/persistence/**"], "exclude": [] },
  "browser": { "select": "file", "path": "varar/browser.select" },
  "smoke":   { "select": "tag",  "tags": ["smoke", "browser"] }
}
```

- A group name matches `[a-z0-9][a-z0-9-]*`.
- `groups` defaults to `{}`. An unknown `select` value, or a missing field for
  the chosen selector, is a config error, like any other wrong type.
- A selector is a **pure function** from the planned examples of the project to
  a subset of them. It lives in the core. It reads no file and no environment:
  the shell reads the config, any selection file and the variable, and passes
  them in.
- A group takes **exactly one** selector. There is no list of selectors and no
  rule for combining them: each mechanism stays separately observable, which is
  what lets feedback tell us which ones earn their place. A project that wants
  "these tags plus that directory" declares two groups and runs both.
- An example may be in any number of groups. Groups don't refer to each other.

### 2. `VARAR_GROUP` picks the group for a run

- **Unset or empty:** every example runs, as today.
- **Set to a declared group:** only that group's examples run.
- **Set to anything else:** the run fails before any example runs, naming the
  unknown group and listing the declared ones. It must never fall back to
  running everything, or to running nothing.

One group per run. A project with four levels runs its test command four times.

**The state factory receives the group.** The factory gains one argument, a
run context whose `group` is the picked group's name, or absent when none was
picked:

```ts
const { stimulus, sensor } = steps(async ({ group }) => ({
  library: await openDriver(group ?? 'direct'),
}))
```

So one switch drives both filtering and assembly, and user code reads no
environment variable to get there. Varar does not require it: a factory may
ignore the argument, and a project can filter with `VARAR_GROUP` and assemble
from a variable of its own. The group name reaches the factory through the
`createContext` port, which the shell calls; the core still reads no
environment.

Varar does not go further than handing over the name. Which driver a group
means is the project's code (see "A Varar-owned driver registry" under
Alternatives).

Adapters whose framework has a native flag may add one beside the variable
(`--varar-group`, as pytest already has `--varar-update`). The variable works in
every port.

### 3. Three selectors

**`glob`** — `include` and `exclude`, plain globs over oath paths with the same
semantics as `docs`. An oath that `docs` doesn't discover is not selected by any
group. This is file-level selection that `docs` nearly offers already; having it
as a selector lets a project keep one `docs` and several groups.

**`file`** — `path` names a **selection file**, written by people and committed.
Its lines have the format of `varar.lock` (ADR 0017), so a line can be copied
from the lock:

```
# varar/browser.select
varar/library.md	Maya borrowed *Emma*, due back on June 1, 2026. She returns it …
varar/yahtzee.md
```

- `path<TAB>text` selects the example whose **key** is that text.
- A path alone selects every example in that oath.
- Blank lines and lines starting with `#` are ignored. There is no version
  header: nothing generates this file.
- Order and duplicates don't matter. The file is a set, so `merge=union` is
  correct for it, and `varar init` writes that line for `*.select`.
- A line that selects nothing is an **error** naming the file and line. A
  selection that quietly shrinks is the failure this mechanism must not have.
- Lines match exactly. `VARAR_UPDATE=1` does not rewrite them: a line whose
  example was reworded or removed is the error above, and the fix is to copy
  the new line from `varar.lock` (see open question 1, resolved).

The groups are **not** stored in `varar.lock` itself: see Alternatives.

**`tag`** — `tags` lists tag names; an example is selected when it carries at
least one of them. There is no expression language. Tags are written in the
oath as HTML comments (section 4).

### 4. Tags are HTML comments

```markdown
<!-- @browser -->
## Late fees

Maya borrowed *Emma*, due back on June 1, 2026. …

---

<!-- @browser @smoke -->
Noor borrowed *Kindred*, due back on June 1, 2026. …
```

**Parsing.** A line that starts with `<!--` (after up to three spaces) opens an
HTML comment block, which ends on the line containing `-->`, as in CommonMark.
The parser emits it as its own block.

- A comment block is **not prose**: it is not a paragraph, it can't match a
  step, and it is **not a delimiter**.
- It is never part of a neighbouring paragraph, so it never enters an example's
  key or the lock.
- This amends ADR 0012 for every comment, tag or not. An oath that relied on a
  comment to end an example now needs a `---` or a heading.
- A comment inside a paragraph's line (`text <!-- note --> more`) is unchanged:
  it stays paragraph text.

**Tag comments.** A comment block whose whole content is one or more `@name`
tokens separated by whitespace is a tag comment. A name matches
`[a-z0-9][a-z0-9-]*`. Any other comment is ignored.

**What a tag comment tags** is decided by the next block:

- **a heading** — the section that heading opens, including its subsections.
  Every example in it carries the tags. Above the first heading of an oath this
  tags the whole oath.
- **a paragraph** — the example that paragraph belongs to.
- **anything else, or nothing** — a diagnostic: the tag attaches to nothing.

A tag comment whose paragraph merges into an already open example gets a
diagnostic too. The comment is not a delimiter, so the two paragraphs are one
example, and the author most likely forgot a `---`.

**Consequences for the plan.** `PlannedExample` gains `tags`: the sorted,
de-duplicated union of its own tags and those of every enclosing section.

- The rows of a **header-bound table** all carry the tags of their binding
  paragraph. A single row can't be tagged.
- A **referenced section** (ADR 0016) lends its steps, not its tags. The
  referencing example carries only its own.
- Tags are not part of an example's name or key. Adding or removing a tag is
  never drift.

### 5. Not selected means skipped, and the report says so

An example outside the group is **skipped**, not omitted and not passed.

- Planning, diagnostics and drift detection always cover every example,
  whatever the group. `varar.lock` never depends on `VARAR_GROUP`.
- Adapters report a skipped example with the framework's native skip, so the
  count of what didn't run is on screen.
- The run result (ADR 0014) gains a top-level `group` (the group name, or
  absent when none was picked) and the example status `skipped`. Its `version`
  goes to 3.
- Run results of a group run are written to `.varar/<group>/<oath>.json`. Runs
  without a group keep `.varar/<oath>.json`. A browser run therefore doesn't
  overwrite the result of the full run, and a consumer can read each level.

A step in a slow driver must never be a no-op so that an example "passes" there.
Skipping is the honest version of that.

**Per-group results make levels comparable.** An oath is a statement about the
application, so its verdict should not depend on the level it ran at (see
[Why the same oath passes at every level](https://varar.dev/explanation/one-oath-many-levels/)).
With one result per group on disk, a report can line the groups up per example
and show "passes in `direct`, fails in `http`", which confines the fault to
that level's driver and adaptor. That report is not part of this ADR; the
per-group location is what makes it possible later.

### 6. The corpora that pin it

A concept no corpus pins drifts, so this lands with:

- a bundle whose factory records the group it was handed, with and without a
  group picked;
- `conformance/config/cases/` — `groups` with each selector, an unknown
  selector, a bad group name;
- the plan goldens — `tags` on every example, and a bundle whose oath covers
  each attachment rule and both diagnostics, plus the comment-is-not-a-delimiter
  rule;
- a new `conformance/selection/` — oaths, a config, a selection file and, per
  group, the expected set of selected keys, including the error cases;
- `conformance/run-results/expected.json` — `group` and a skipped example;
- `conformance/adapter/` — the smoke contract runs one example project with a
  group and requires a skipped example to be reported as skipped;
- `parity.json` — a `select` capability in every port.

## Consequences

- **Every port changes:** the parser (comment blocks), the plan (`tags`), the
  config reader, the selectors, every adapter (reading the variable, native
  skip, the run-result path) and the run-result writer.
- **Breaking, narrowly.** A comment no longer ends an example, and a comment
  directly above a step paragraph leaves that example's key, so its lock line
  changes once. Both are rare. The release note says to add a `---` where a
  comment was used as a separator and to run once with `VARAR_UPDATE=1`.
- **Run-result consumers** (the editor, the LSP, CI gates) must accept version
  3, `skipped` and the per-group directory.
- **`file` needs tooling to be pleasant.** Nobody will type a lock line. The
  LSP gets a code action on an example ("add to group …") and the CLI a command
  that does the same, both using the plan as the pick list.
- **"No tags in v1" stops being true.** `varar-for-cucumber-users` and the
  migration guide change, and CLAUDE.md's "intentionally absent" list loses the
  line.
- **Documentation.** One how-to guide, "Run the same oaths at several levels",
  showing assembly and filtering together, with an example project that runs
  against two drivers. Reference entries for `groups`, the selection file, tag
  comments and `VARAR_GROUP`.

## Alternatives considered

- **Store the groups in `varar.lock`** as a third column. Rejected. Under
  `merge=union` two branches that label one line differently both survive, and
  duplicate lines mean something in v3, so the merge leaves a phantom entry and
  no rule for which labels win. The lock is generated and rewritten on every
  writing run; hand-edited data in it needs a preserving writer in eight ports.
  And a malformed lock reads as "no baseline", which would silently drop the
  filter. Selection files reuse the lock's format and identity without these
  problems.
- **Visible tags** (`@browser` as text, or a hashtag). Rejected: it puts
  runner-only markup in front of the reader, which is why tags were left out.
- **Tags in frontmatter.** Standard and invisible, but per file, which `glob`
  already covers.
- **Heading selectors in the config** (`varar/library.md#late-fees`). Per-example
  granularity with no markup, but a renamed heading breaks the selection, and
  ADR 0017 already rejected headings as identity for that reason. The `file`
  selector does the same job on the key.
- **A tag expression language** (`@browser and not @slow`). Rejected for now.
  "Any of these tags" covers the level use case. If feedback shows a need, a
  group can grow an `exclude`.
- **Derived selection ("cover")** — the smallest set of examples that runs every
  step definition at least once, on the argument that a slow level tests the
  wiring of each step and not the business rules. It needs no markup and
  maintains itself, but it is unproven and misses bugs that depend on a
  sequence. Deferred: it would be a fourth selector, `{ "select": "cover" }`,
  and the seam in section 1 leaves room for it.
- **Omit instead of skip.** Simpler for adapters, and what `docs.exclude` does.
  Rejected: a level that silently runs 12 of 300 examples invites the belief
  that the other 288 were checked there.
- **A Varar-owned driver registry** (Varar picks the adapter for the group).
  Rejected: assembly already works with a variable and a factory, differs per
  language, and is the user's code.

## Open questions

1. **Fuzzy re-identification on `VARAR_UPDATE=1`** for selection files reuses
   the drift rule, but a wrong match here changes what runs, not just what the
   baseline says. *Resolved: exact match plus the dangling-line error. Nothing
   rewrites a selection file.*
2. **The run-result location** `.varar/<group>/<oath>.json` assumes consumers
   want one result per level. If the editor only ever shows one, a single file
   with `group` in it would do.
3. **A tag on a single header-bound row.** There is no place for a comment
   inside a GFM table. Unsupported until someone needs it.

## Implementation notes

- The run result's `version` stays `3`: ADR 0021 had already moved it to 3 in
  the same unreleased version, and `group` and `skipped` arrived alongside.
- The core's selector takes the oath paths a `glob` selector matched, not the
  globs: each port resolves them with the code it uses for `docs`, so the core
  reads no file. No corpus pins glob semantics across ports, as none does for
  `docs`.
- Tag diagnostics: `tag-attaches-to-nothing` is an error (a selection would
  quietly shrink), `tag-merges-into-example` a warning (the tags still apply).
- *Added for #220:* a tag comment above a heading whose section, subsections
  included, holds no example is `tag-attaches-to-nothing` too. A tagged section
  is thereby a declaration that it holds an example, which fails from the first
  run rather than only once drift has a baseline. Candidates a reference
  consumes count as covered: they run where they are referenced. A tag above
  the first heading of an oath with no example is not reported yet.
- Adapters that plan the whole project at once (Go, Ruby, Rust, Dart) fail the
  whole run on a selection file line that selects nothing; those that plan
  per oath (vitest, pytest, unittest, JUnit, Kotest, vstest) fail that oath
  with one `varar:selection` test. Both fail loudly, which is what §3 asks.
- "Add to group" is one store method behind three faces: the LSP code action
  (on an example, one per `file` group), `varar group add`, and the MCP tool
  `add_to_group`. A `glob` or `tag` group is refused: a tag comment is how an
  example joins a tag group, and it is written in the oath itself.
