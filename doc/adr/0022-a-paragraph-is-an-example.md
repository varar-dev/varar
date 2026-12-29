# ADR 0022 — A paragraph is an example

- **Status:** Accepted
- **Date:** 2026-12-29
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, parsing, gfm, cross-language, breaking
- **Related:** supersedes the grouping rule of
  [ADR 0012](0012-example-delimiters.md); [ADR 0016](0016-reuse-is-a-link.md)
  (reference blocks); [ADR 0017](0017-example-names-and-identity.md) (example
  names)

## Context

ADR 0012 made an example run from one delimiter (heading, `---`, prose
paragraph) to the next. Its stated consequence: two matching paragraphs with
only a blank line between them are **one** example sharing one state.

That rule exists for one case: an example with a table or doc string in the
middle. GFM requires a blank line after a table, so the paragraph that follows
it has to be a separate paragraph, and it has to continue the example.

For every other case the rule surprises. A Markdown reader sees two paragraphs
and expects two examples. While building the second browser tutorial, both the
author and the agent wrote

```markdown
The answer to the great question of life, the universe and everything is 42.

The answer to the weird question of life, the universe and everything is 77.
```

and expected two examples. It is one, and the second sentence saw the first
one's state. Nothing in the rendered Markdown says so.

## Decision

**A matching paragraph starts a new example**, unless the block before it is
one of the three that Markdown forces into a block of their own:

1. a **table** attached to the example,
2. a **doc string** (fenced block) attached to the example,
3. a **reference block** (a paragraph that is only a link to an oath section,
   ADR 0016).

The items of one list are one example too (see below).

After one of those, a matching paragraph continues the open example. This keeps
the multi-table example of ADR 0012 and the "shared setup, then my own steps"
shape of ADR 0016 exactly as they are written today.

Everything else in ADR 0012 stands:

- A heading, a `---` and a prose paragraph still end an example, also after a
  table. That is how to start a new example straight after a table.
- A paragraph hugging a table is still a table row.
- An example with several steps and no table is written as **one paragraph**
  (several sentences), as the pharmacy example already is.

The rule is defined on blocks, not on blank lines. Counting blank lines is not
needed, and a comment between two paragraphs changes nothing.

### List items

**A list is one example: each item is a step in it.** A matching list item
continues the open example when the candidate before it is a list item too.

```markdown
- Alice has £10.
- She buys a coffee for £3.
- She has £7 left.
```

One example, as under ADR 0012. A list is one block in Markdown and reads as
one sequence, so this is what a reader expects, and it gives a multi-step
example a second shape besides the single paragraph.

For one example per item, use a header-bound table, which already runs one
example per row (from `roman-numerals.md`):

```markdown
Each row gives an example of a decimal and a roman number:

| decimal | roman |
| ------: | :---- |
|       3 | III   |
|       4 | IV    |
```

A list after a paragraph starts a new example, like any other block: the
paragraph before it is not a table, doc string or reference block.

## Alternatives rejected

- **Two blank lines as a boundary.** Simple, and breaks no existing oath. But
  `prettier` collapses any run of blank lines to one and `markdownlint` MD012
  flags them (ADR 0012 rejected three-or-more for the same reason), it renders
  the same as one blank line, and it gives meaning to whitespace GFM ignores.
  A formatter would silently merge two examples.
- **Keep ADR 0012 and warn** when two paragraphs merge across a blank line with
  no table between them. Breaks nothing, but the reader still has to learn that
  paragraphs merge, and every such oath carries a warning or a `---`.
- **Keep ADR 0012 as is**, relying on an editor to draw a line where each
  example starts and ends. That shows the boundary only in an editor with the
  Varar language server, not on GitHub or the rendered website.
- **A warning when an example that ends with a table takes in the next
  matching paragraph.** That paragraph may have been meant as a new example,
  but it is also exactly the multi-table example the exception exists for. Not
  wanted.

The objection ADR 0012 raised against context-dependent rules, that one cannot
see from the Markdown where an example ends, applies here to the three
exceptions. It is accepted because each exception is a block that visibly
belongs to the sentence above it, and because an editor can draw the boundaries.

## Implementation

The change is in `plan()` only. `structure()` and the serialized `var-doc`
artifact do not change: a candidate already carries its trailing tables and
fences in `body`, and `precededByDelimiter` is still needed for a heading or
`---` after a table.

- A matching candidate merges into the open example when `precededByDelimiter`
  is false **and** the previous candidate merged into that example ends with an
  attachment (`body.length > 1`), was a reference block, or was a list item
  and this one is a list item too. Otherwise it starts a new example.
- Two lists with nothing but a comment between them count as one: the planner
  sees two adjacent list items and does not ask which list each is from.
- A reference block itself joins the open example whenever no delimiter
  precedes it, as before: ADR 0016 lets a reference stand in the middle of an
  example (a shared act) or at its end (shared assertions), and a link has to
  be a paragraph of its own. Everything it splices in still joins one example.
- `tag-merges-into-example` now fires only after a table, doc string or
  reference block. A tag comment above any other paragraph tags the example
  that paragraph starts.
- A header-bound table stays standalone.

## Consequences

- **Breaking** (`fix(spec)!`), in every port, with the conformance goldens
  regenerated from the TypeScript reference.
- **Measured on 2026-12-29**: of 109 examples in 53 oaths (the 36 conformance
  bundles and `examples/typescript-vitest`), 9 examples in 6 oaths merge two
  paragraphs with no table or doc string between them. Two more merge after a
  table or doc string and are untouched (exceptions 1 and 2).
  - 7 of the 9 are a reference block followed by the example's own paragraph
    (`reuse.md` twice, bundles 20, 21 and 25, bundle 32 twice). Exception 3
    keeps them whole. Without it, reuse as ADR 0016 describes it would break.
  - 2 would split: bundle 24 `An optional that is absent, then present` (two
    stimuli, each then an example of its own), and bundle 32 `A comment is not
    a delimiter`, which pinned a tag comment between two merged paragraphs and
    is now written as two list items.
  - Bundle 18 gains sections that pin the rule: only the paragraph straight
    after a table continues, a list is one example, a list after a paragraph
    starts a new one, and a list after a table continues.
  - No oath merges list items, so the list rule changes nothing measured here.
- **Existing projects**: an example written as several table-less paragraphs
  splits, and the later parts lose the state the earlier ones set up. They fail
  loudly where a sensor depended on that state; an example left with no sensor
  is already a diagnostic. The migration is to join the paragraphs into one.
- **`varar.lock` does not change, and nothing drifts.** The baseline records
  every candidate paragraph that is part of an example (`liveExamples` in
  `drift.ts`), not one entry per example. Splitting an example leaves each of
  its paragraphs part of an example, so the recorded list is the same before
  and after, and neither drift nor "new example" is reported. Each port's
  drift tests pin it.
- **Names** (ADR 0017): each split-off part is a new example named by its own
  first paragraph, so test names and group selection files (ADR 0020) that
  name the merged example keep pointing at its first part only.
- The website reference, the Varar agent skill (which explains why an example
  "splits in two") and the glossary need the new rule.
- ADR 0012's status becomes "Superseded in part by ADR 0022" when this is
  accepted.
