# ADR 0017 — An example's name is its heading; its identity is its text; the lock is a set

- **Status:** Proposed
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
  line, even when neither changed an example. It is never read for detection: ADR
  0002's implementation note records that detection always re-plans, "the
  fingerprint is recorded but not used to gate detection". Today it is only
  type-checked on parse.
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

An example's **name** is presentation only:

- If the example's innermost heading (`scopeStack`'s last entry) encloses no
  other example, the name is that heading's text.
- If several examples share the innermost heading, each is named
  `<heading> › <first sentence>`. The first sentence is the first sentence of the
  example's primary block, not the whole paragraph. If two names are still equal,
  ` (2)`, ` (3)` … is appended in document order.
- With no enclosing heading, the name is the first sentence, disambiguated the
  same way.

Header-bound table rows keep their row naming under the binding paragraph's
name. Adapters that nest (`describe`, JUnit containers) may render the outer
`scopeStack` entries as nesting; flat reporters show the name alone. The run
result's `name` field carries the new name: same field, new value.

A name is derived from the plan, so it is pinned by the plan goldens and changes
in every port at once (a `spec` change).

### 2. Identity stays the text

The text that today is the name becomes the example's **key**: the normalised
primary-block text, with drift matching unchanged (exact match, then word
similarity ≥ 0.5). `PlannedExample` gains `key` beside `name`.

The vitest stale-transform guard compares keys, not names, because two examples
under one heading can't be told apart by a disambiguated name.

### 3. The lock becomes a sorted set of lines

`varar.lock.json` (version 2) is replaced by **`varar.lock`** (version 3), a
text file with one example per line, sorted by path and then key:

```
# varar.lock v3 — generated by Varar; commit it. See https://varar.dev/reference/examples/#drift-detection
varar/library.md	Ben borrowed *Dune*, due back on June 12, 2026. When he asks to borrow *Hyperion* …
varar/library.md	Maya borrowed *Emma*, due back on June 1, 2026. She returns it on June 6, 2026 …
varar/library.md	Noor borrowed *Kindred*, due back on June 1, 2026. When she asks to borrow …
```

- **Fields:** the oath path, a tab, then the key. A key is already one line
  (normalisation collapses whitespace), so no escaping is needed beyond turning
  any tab into a space.
- **Duplicates:** an oath with several identical keys records each one with an
  occurrence suffix (`key\t#2`). This replaces `line` as the tie-breaker, and it
  changes only when duplicates are reordered among themselves.
- **Dropped:** `sourceHash` and `line`.
- **An oath with no examples** (for example, one whose sections are all consumed
  by references, ADR 0016) gets a line with an empty key, so pruning can still
  tell "baselined with nothing" from "never baselined".

Git merges such a file line by line. Edits to different examples, or to
different oaths, never conflict. Two branches changing the same example still
conflict, which is a real conflict.

**Recommended (opt-in):** `varar.lock merge=union` in `.gitattributes`. A union
merge keeps both sides' lines. The extra lines are harmless: a baseline entry
that matches nothing in the source counts as removed, not drifted, and the next
run rewrites the file without it. One case does surface: if one branch
deliberately turned an example into prose and the other branch's lock still lists
it, the merged lock reports drift once. That is the right question to ask after
such a merge, and `VARAR_UPDATE=1` answers it. The docs and `varar init` suggest
the line; Varar doesn't edit `.gitattributes` itself.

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
  lock reader and writer, and `conformance/adapter/smoke.sh`, which reads the lock
  with `jq`. The plan goldens gain `key` and change `name`. The run-results corpus
  changes `name` values. `parity.json`'s `drift` entry follows.
- **Test names change everywhere on upgrade.** CI histories keyed by test name
  (flaky-test trackers, JUnit XML trend reports) start fresh. This is the
  breaking part, and it needs a `BREAKING CHANGE:` note.
- **Lock churn drops** to "an example was added, removed or rewritten". Prose
  edits, typo fixes and line shifts no longer touch the file.
- **The run result loses nothing.** It keeps its own per-document `sourceHash`
  (ADR 0014), which is used, to tell a stale failure from a live one.
- **Tooling that parsed `varar.lock.json`** (we know of none outside this repo)
  breaks once, at the migration release.

## Alternatives considered

- **Keep JSON; drop `sourceHash` and `line` only.** This is cheap and removes most
  conflicts: those caused by the hash line and by line shifts. Adjacent example
  edits would still share hunks, and union merge stays impossible. It is a
  reasonable first step if this ADR is too much at once, since the v2 reader only
  needs to stop requiring the two fields.
- **JSON Lines.** One JSON object per line merges line by line too, but every
  line repeats its keys and quotes, and it isn't easier to read than tab-separated
  text.
- **Name by heading, identify by heading.** Rejected: renaming a heading would
  look like drift, and examples under one heading couldn't be told apart.
- **Name by first sentence only (no headings).** Shorter than today, but it keeps
  #123's six-identical-names case.

## Questions for the decider

1. **Disambiguation:** `Heading › first sentence`, or the issue's `Heading (2)`?
   The first is longer but says which example failed. The second is stable under
   rewording.
2. **Scope:** one ADR and one breaking release, or ship "drop `sourceHash` and
   `line`" now as a non-breaking v2 change and do the rest later?
3. **`.gitattributes`:** suggest `merge=union` in docs only, or have `varar init`
   write it?
4. **File name:** `varar.lock` (signals the format changed), or keep
   `varar.lock.json` with text content (no rename, but a misleading extension)?
