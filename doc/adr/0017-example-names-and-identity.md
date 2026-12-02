# ADR 0017 — An example's name is its heading; its identity is its text; the lock is lines of text

- **Status:** Accepted (implemented)
- **Date:** 2026-12-02
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, drift, run-result, reporting, cross-language, breaking
- **Issues:** #123 (example names), lock-file merge conflicts (no issue yet);
  context from #124 and #118
- **Amends:** [ADR 0002](0002-drift-detection-and-acknowledgment.md) (the baseline format)

## Context

One string does three jobs today. `deriveExampleName` takes an example's first
paragraph, collapses whitespace, strips a trailing `.`/`!`/`?`, and the result is:

1. **the test name** every adapter reports (vitest, pytest, JUnit, Kotest,
   RSpec, Minitest, cargo test, vstest, go test), and `name` in the run result
   (ADR 0014);
2. **the example's identity** in `varar.lock.json`, which drift re-identifies
   after edits by exact match, then by word similarity (Jaccard ≥ 0.5);
3. **the vitest stale-transform guard's key**: the build-time plan and the
   runtime plan must agree on each example's name at each index.

Each job wants something different, and the one string serves none of them well.

**As a name it is unreadable at both ends (#123).** Prose oaths give 200-character
test names. Examples that open with the same sentence ("Given the following
people have accounts:") give six identical names, so a failure report doesn't
say which one failed. The heading directly above an example usually names it
better, and every port's core already computes it: `scopeStack`, the chain of
heading texts above an example, is in every `Plan` and pinned by the conformance
goldens. Most adapters never show it.

**As an identity it is right.** Paragraph text survives moves and moderate
rewording, and a changed heading isn't drift. Nothing about #123 argues for
changing it.

**As a lock it conflicts constantly.** A lock entry is:

```json
"varar/library.md": {
  "sourceHash": "fnv1a:1622dfca",
  "examples": [
    { "name": "Maya borrowed *Emma*, due back on June 1, 2026. She returns it …", "line": 3 },
```

- `sourceHash` changes on **every** edit to the oath, including typo fixes in
  prose. Two branches that touch the same oath therefore always conflict on that
  line, even when neither changed an example. It was meant as a fast path: ADR
  0002 planned to skip detection when the oath's hash matched the baseline's. The
  fast path was abandoned during implementation because it is unsound. The main
  kind of drift is a step renamed or deleted while the Markdown stays untouched,
  so a matching hash proves nothing. ADR 0002's implementation note records
  that detection always re-plans, and "the fingerprint is recorded but not used
  to gate detection". Today every port writes it and only type-checks it on
  parse, and no port or editor reads it. A sound fast path would have to hash
  the step definitions too, and since #130 planning is fast enough not to need
  one. The run result's own `sourceHash` (ADR 0014) is a different field, and it
  is used: it tells a stale failure from a live one.
- `line` changes whenever anything is inserted above the example. It only breaks
  ties between equally similar paragraphs.
- The JSON layout is five lines and two levels of nesting per example, so edits
  to neighbouring examples land in the same diff hunk, and a JSON file can't be
  merged line by line without breaking its syntax.

**What the three issues share.** Example boundaries depend on matching (ADR 0012):
a sentence that matches nothing is prose, and prose ends an example. So anything
that silently changes what matches also moves boundaries, and with them names and
identities:

- a capitalised first word (#118);
- a parameter type the build-time scan can't see (#124);
- a renamed step (drift, by design).

This ADR doesn't change that rule. It does stop treating names as identities, so
a boundary change surfaces as one clear signal (drift, or a guard failure that
names its cause) instead of as renamed tests.

## Decision

### 1. Names come from headings

An example's **name** is presentation only. It is derived from the planned
examples of one oath, in document order:

1. **Header-bound table rows** keep today's name: their cells joined with
   ` / `, nested under the binding paragraph.
2. **Every other example** is grouped by its `scopeStack` (the full chain of
   heading texts above it).
   - If the group holds only this example and the chain is not empty, the name
     is the innermost heading's text.
   - If the group holds several examples, each is named
     `<innermost heading> › <first sentence>`.
   - With no enclosing heading, the name is the first sentence.

   The **first sentence** is the first sentence of the example's key (below),
   split the way steps are split into sentences, with any trailing `.`, `!` or
   `?` removed.
3. **Duplicates:** if names in the oath are still equal, the second and later
   occurrences, in document order, get ` (2)`, ` (3)` … appended.

Adapters that nest (`describe`, JUnit containers) may render the outer
`scopeStack` entries as nesting. Flat reporters show the name alone. The run
result's `name` field carries the new name: same field, new value.

A name is derived from the plan, so it is pinned by the plan goldens and changes
in every port at once (a `spec` change).

### 2. Identity stays the text

What is today the name becomes the example's **key**: its first paragraph's text
with whitespace collapsed and a trailing `.`, `!` or `?` removed (today's
`deriveExampleName`), including the rule that an example opening with a
reference is keyed by its own first matching paragraph. `PlannedExample` gains
`key` beside `name`.

The vitest stale-transform guard compares keys, not names, because two examples
under one heading can't be told apart by a disambiguated name.

### 3. The lock becomes lines of text

`varar.lock.json` (version 2) is replaced by **`varar.lock`** (version 3). As in
version 2, the lock records every example-producing **paragraph** (a live
candidate), not every merged example, so it doesn't depend on example grouping
or on names. Each paragraph is recorded by its text, normalised the same way as
a key. One paragraph per line:

```
# varar.lock v3 — generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection
varar/consumed.md
varar/library.md	Maya borrowed *Emma*, due back on June 1, 2026. She returns it on June 6, 2026 …
varar/library.md	Noor borrowed *Kindred*, due back on June 1, 2026. When she asks to borrow …
varar/library.md	Ben borrowed *Dune*, due back on June 12, 2026. When he asks to borrow *Hyperion* …
```

- **Header:** the first line is exactly
  `# varar.lock v3 — generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection`.
  Other lines starting with `#`, and blank lines, are ignored on read.
- **Lines:** the oath path, a tab, then the paragraph text. Normalisation
  collapses whitespace, so the text is always one line and needs no escaping.
- **Order:** oaths are sorted by path, as in version 2. Within an oath,
  paragraphs are listed in document order.
- **Duplicates:** a paragraph text that occurs several times is written several
  times. In drift matching, the k-th occurrence of a text in the lock prefers
  the k-th of the equally best candidates in document order (the last of them
  if there are fewer). This replaces `line` as the tie-breaker.
- **An oath with no example-producing paragraph** (for example, one whose
  sections are all consumed by references, ADR 0016) is written as its path
  alone, with no tab. Pruning can then still tell "baselined with nothing" from
  "never baselined".
- **Dropped:** `sourceHash` and `line`.
- **Malformed input** (no v3 header, or a line without a path) reads as "no
  baseline", exactly as an unparseable version 2 file does today.

Git merges such a file line by line. Edits to different examples, or to
different oaths, never conflict. Two branches changing the same example still
conflict, which is a real conflict.

**`merge=union`:** `varar init` writes `varar.lock merge=union` to
`.gitattributes`, adding the line to an existing file and creating the file if
there is none. `varar init` exists in the TypeScript, Python and Ruby ports.
The docs give the same line to projects set up without it, which includes every
Java, Kotlin, Rust, C# and Go project. A union
merge keeps both sides' lines. The extra lines are harmless: a baseline entry
that matches nothing in the source counts as removed, not drifted, and the next
run rewrites the file without it. One case does surface: if one branch
deliberately turned an example into prose and the other branch's lock still lists
it, the merged lock reports drift once. That is the right question to ask after
such a merge, and `VARAR_UPDATE=1` answers it. Outside `varar init`, Varar
never touches `.gitattributes`.

**Migration:** for one minor release every port reads `varar.lock.json` when
`varar.lock` is absent, and the first writing run writes `varar.lock` and deletes
the JSON file. After that the JSON reader goes.

### 4. Out of scope

- **Matching rules.** Case-sensitivity and the `The/the` idiom stay as triaged in
  #118. Making a non-matching sentence visible (near-miss lint, LSP diagnostic)
  belongs there.
- **Whether prose ends an example (ADR 0012).** Unchanged.

## Consequences

- **Every port and adapter changes:** naming in the core, `key` in the plan, the
  lock reader and writer, and `conformance/adapter/smoke.sh`, which now reads the
  lock as lines of text. The plan goldens gain `key` and change `name`, and
  bundle 14's oath was extended to pin every naming rule. `parity.json`'s
  `drift` entry follows.
- **Test names change everywhere on upgrade.** Several adapters (Go, Rust, .NET,
  pytest, unittest, Minitest) used to build their own display names from the
  innermost heading, with `[n]` or `_n` suffixes for repeats. They now show the
  planned name, keeping a suffix only as a last resort for names that still
  collide (header-bound rows with equal cells in different tables). So
  `go test -run` patterns, pytest node ids and CI histories keyed by test name
  (flaky-test trackers, JUnit XML trend reports) start fresh. This is the
  breaking part, and it needs a `BREAKING CHANGE:` note.
- **Drift reconciliation loses its `source` argument** in every port: with no
  `sourceHash` to compute, nothing reads it.
- **Lock churn drops** to "an example was added, removed or rewritten". Prose
  edits, typo fixes and line shifts no longer touch the file.
- **The run result loses nothing.** It keeps its own per-document `sourceHash`
  (ADR 0014), which is used, to tell a stale failure from a live one.
- **Tooling that parsed `varar.lock.json`** (we know of none outside this repo)
  breaks once, at the migration release.

## Alternatives considered

- **Keep JSON; drop `sourceHash` and `line` only.** This is cheap and removes most
  conflicts: those caused by the hash line and by line shifts. Adjacent example
  edits would still share hunks, and union merge stays impossible. Rejected as a
  separate first step: the names change in a breaking release anyway, and one
  migration is easier on users than two.
- **JSON Lines.** One JSON object per line merges line by line too, but every
  line repeats its keys and quotes, and it isn't easier to read than tab-separated
  text.
- **Name by heading, identify by heading.** Rejected: renaming a heading would
  look like drift, and examples under one heading couldn't be told apart.
- **Name by first sentence only (no headings).** Shorter than today, but it keeps
  #123's six-identical-names case.

## Decisions taken (2026-12-02)

1. **Disambiguation:** `Heading › first sentence`, numbered ` (2)`, ` (3)` … when
   that is still identical. It says which example failed, which `Heading (2)`
   alone does not.
2. **Scope:** everything ships in one breaking release: names, keys and the new
   lock format together.
3. **`.gitattributes`:** `varar init` writes the `merge=union` line, and the docs
   show it to everyone else.
4. **File name:** `varar.lock`. The new name signals the new format, and a
   `.json` extension on a text file would mislead.
