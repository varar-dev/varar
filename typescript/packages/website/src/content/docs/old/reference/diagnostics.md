---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Diagnostics
description: Every problem Varar reports on an oath or a step without running it — the codes, their severity, and what each one means — in the editor and in the MCP `diagnostics` tool.
---

Varar checks your oaths against their step definitions without running
anything. It reads the step files statically, in every language, and plans
every oath the config discovers.

Two tools report the result, from the same engine:

- the [language server](/old/reference/editor-support/), which underlines each
  problem in your editor;
- the [`diagnostics` tool](/old/reference/mcp/) of the MCP server, which lists them
  for a coding agent.

## Codes

| Code | Severity | What it means |
| --- | --- | --- |
| `ambiguous-match` | error | Two or more step definitions match one sentence. Varar refuses to guess, so the example cannot run. |
| `oath-without-examples` | error | An oath in which no sentence matches a step, so nothing in it runs. See [An oath must hold an example](/old/reference/examples/#an-oath-must-hold-an-example). |
| `error-fence-without-step` | error | An [expected-to-fail](/old/reference/examples/#expected-to-fail-examples) `error` fence sits on an example with no step to produce that failure. |
| `reference-not-found`, `reference-empty`, `reference-cycle`, `ambiguous-anchor` | error | A [reference block](/old/reference/examples/#reference-blocks) that resolves to no oath, to no steps, back to itself, or to an anchor two headings share. |
| `tag-attaches-to-nothing` | error | A tag comment that tags nothing: it is not directly above a heading or an example, or it is above a heading whose section, subsections included, holds no example. |
| `tag-merges-into-example` | warning | A tag comment above a paragraph that continues the example before it. It tags that whole example. Add a `---` or a heading above the comment to start a new one. |
| `near-miss` | warning | A sentence that would match a step if its first letter weren't capitalised. [Matching is case-sensitive](/old/reference/examples/#how-a-sentence-matches), so it is prose, usually by accident. The message gives the fix: the expression with the capitalised word added as an alternation, such as `The/the visitor checks out the basket`. |
| `example-without-sensor` | warning, or [as configured](/old/reference/configuration/#diagnostics) | An example in which every step is a stimulus. It checks nothing but that its steps don't throw, usually because the sentence that states the outcome matches no step and is prose. An example with an [`error` fence](/old/reference/examples/#expected-to-fail-examples) is exempt, because its failure is the outcome. A table bound by its header is reported once, at the paragraph above it. It is held back while the oath has an error, because an ambiguous sentence is not planned and may be the sensor. |
| `orphan-step` | warning | A step definition that no sentence in any oath matches. It is dead code, often the half of a rename that was left behind. It is the one diagnostic reported in a step file, at the expression. It is held back while any error is reported, because an ambiguous sentence leaves all its candidate steps unmatched. |
| `drift` | warning | A paragraph that `varar.lock` records as an example no longer matches any step. See [drift detection](/old/reference/examples/#drift-detection). A run fails on drift; here it is a warning. |

The errors also fail a run. These tools report them earlier, without running
anything.

One code has a level you choose. `example-without-sensor` is a warning unless
[`diagnostics`](/old/reference/configuration/#diagnostics) in `varar.config.json`
turns it off or makes it an error, and as an error it fails a run like the
others.

## What is never reported

**A sentence that matches no step definition.** That is prose, and prose is the
point: an oath is a document that happens to be executable, so most of its
sentences are documentation. There is no "undefined step" list, on purpose. See
[Varar for Cucumber users](/old/explanation/varar-for-cucumber-users/).

Four things come close, and all are in the table above. A `near-miss` is a
sentence that misses a step only by its capital first letter. `drift` is a
sentence that used to be an example and stopped matching. An oath in which
*no* sentence matches is reported once, as `oath-without-examples`, for the
oath and not for any sentence. And an example in which no sentence matches a
sensor is reported as `example-without-sensor`, for the example and not for
the sentence that was meant to be one.

## What a diagnostic holds

In the editor, a diagnostic underlines its source range. Two of them carry a
quick fix: `near-miss` offers to add the alternation to the step expression,
and `drift` offers to accept the paragraph as prose.

The MCP `diagnostics` tool returns one object per problem:

```json
{
  "diagnostics": [
    {
      "path": "varar/division.md",
      "line": 3,
      "col": 1,
      "severity": "error",
      "code": "ambiguous-match",
      "message": "Ambiguous step: \"I divide 6 by 3\"\nMatched by:\n  'I divide {int} by {int}'    at src/varar/division.steps.ts:5\n  'I divide 6 by {int}'    at src/varar/division.steps.ts:7"
    }
  ]
}
```

`path` is relative to the project root. `line` and `col` are 1-based.

These are diagnostics about your source. They are a different thing from the
[run results](/old/reference/run-results/) a run writes to `.varar/<oath>.json`,
which record what happened when the examples executed. The editor shows those
too, on the Markdown they belong to.
