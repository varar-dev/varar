# ADR 0024 — Accepting a mismatch edits the oath from the run result

- **Status:** Proposed (implemented: the field in every port, accepting in `@varar/server`)
- **Date:** 2026-12-30
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, run-results, editor, mcp, cross-language
- **Related:** [ADR 0023](0023-an-image-is-a-slot.md) (its open question 2:
  how an image is accepted); [ADR 0014](0014-run-results-are-a-cross-port-contract.md)
  (the run result gains a field);
  [ADR 0002](0002-drift-detection-and-acknowledgment.md) (the other thing a
  project accepts)

## Context

ADR 0023 made an image a cell. When it differs, the run writes the image the
sensor made under `.varar/artifacts/`, and the only way to take it as the new
expectation is to copy that file over the one the oath points at, by hand.
ADR 0023 left open what should do the copying: a code action, a command, or a
flag on the run.

The same question exists for every other cell. A table cell that says `IX`
where the software says `VIIII` is fixed today by retyping. An image only made
the question unavoidable, because nobody can retype a PNG.

Two things constrain the answer:

- There is no `varar` command. It was removed (#231); what a person or an agent
  does outside a test run goes through `@varar/server`, from the editor and
  from the MCP server.
- Drift is already accepted by a flag on the run (`VARAR_UPDATE=1`), in all
  eight ports.

## Decision

### Accepting is a function of the oath and its run result

For each mismatched cell the run result (ADR 0014) already has where the
expected text is in the oath (`from`, `to`), what the software produced
(`actual`), and for an image the path of the produced file. That is enough to
accept without running anything:

```ts
// @varar/core, pure
function acceptEdits(source: string, results: OathResults, select?: Selection): AcceptPlan

// named planAccept in the code; `sources` answers a document's text by path
type AcceptPlan = {
  edits: ReadonlyArray<{ path: string; from: number; to: number; text: string }>
  copies: ReadonlyArray<{ from: string; to: string }>
  skipped: ReadonlyArray<{ path: string; from: number; to: number; reason: string }>
}
```

- **A text cell** becomes an edit: the source between `from` and `to` is
  replaced.
- **An image cell** becomes a copy: the text between `from` and `to` is the
  image's target, resolved against the oath's directory, and the produced file
  is copied over it. A baseline that does not exist yet is created the same
  way.
- **A cell that cannot be accepted** is skipped, with the reason.

The shell applies the plan. Nothing is accepted during a test run, and a plain
run still never writes an oath or an image.

### It is offered by the server, not by the runners

`@varar/server` gains one operation with two faces, as `init` and accepting
drift have:

- **Editor:** a code action on the failing cell, "Replace with actual". The
  server already turns the run result into the diagnostic on that cell.
- **MCP:** a tool, `accept_mismatch`, taking an oath and optionally an example
  or a line. It answers with the plan it applied: every replacement, every file
  copied, every cell skipped.

The run result is the cross-port contract, so this one implementation serves
every port. No adapter changes.

`VARAR_UPDATE` keeps its one meaning. It re-records `varar.lock`, a file the
runner owns. It does not rewrite oaths or images.

### A result is only accepted against the source it was computed from

The staleness contract of ADR 0014 applies unchanged: when the oath's hash is
not the result's `sourceHash`, the offsets are meaningless and nothing is
accepted. A failure inside a referenced section (`docPath`, ADR 0016) is an
edit in that document, checked against that document's hash.

### The run result says what the oath would have to say

`actual` on the wire is text for a person. It is not always what the oath
would have to hold:

| cell | `actual` on the wire | what the oath needs |
| --- | --- | --- |
| table cell, header-bound row | the cell | the same, with `\|` escaped |
| parameter whose type has a `format` | `format(value)` | the same |
| parameter without one | a best-effort rendering | unknown |
| doc string | the content, quoted and escaped | the content, raw |
| image | the produced file's path | that file, copied |

So a cell gains one optional field:

```ts
type CellFailure = {
  from: number
  to: number
  actual: string
  replacement?: string  // the exact text to put between from and to
  // mediaType, difference: ADR 0023
}
```

- `replacement` is present when the core knows the text is in the oath's own
  notation: a table cell, a doc string's raw content, a parameter rendered by
  its type's `format`.
- It is absent when the text is a fallback (ADR 0023's `fallback` side) and for
  an image, which is accepted by copying.
- A text cell without `replacement` is skipped: "this parameter type has no
  format".
- It is optional and additive, so the format stays at version 3.

For that to cover ordinary oaths, **the built-in parameter types get a
`format`**: `{int}`, `{float}` and `{word}` render as written, and `{string}`
renders in quotes, because its span includes them: double quotes, single
quotes when the text has a double quote and no single one, and double quotes
with each `"` escaped when it has both. Before this they had none, so every
built-in parameter was a fallback.

### What accepting does not do

- **It does not re-align a table.** Only the cell's text is replaced.
  Formatting the table is the editor's job.
- **It does not write what a cell cannot hold.** A table cell's text with a
  line break, a bare `|` or outer whitespace has no `replacement`; nor has a
  doc string that does not end its last line or that holds a fence line.
- **It does not accept what the run did not reach.** An example stops at its
  first failing step, so accepting an oath with several wrong steps takes
  several runs.
- **It does not delete produced files.** That is ADR 0023's open question 4.

## Alternatives rejected

- **A flag on the run** (`VARAR_UPDATE=1`, or a second variable). It would be
  the same mechanism as drift, and it works from any terminal. But each of the
  eight adapters would have to learn to edit Markdown. It accepts whatever the
  run reaches, with no way to pick a cell. It writes source files while tests
  run, which parallel workers and watch mode both make fragile. And it makes
  the green run and the rewritten promise one event.
- **A `varar accept` command.** The command line was removed on purpose; one
  operation does not justify bringing a binary back. A project that needs to
  accept from a script has no way to until someone asks for one.
- **Images only.** Simpler, and the case that cannot be done by hand. But a
  cell is a cell: the run result describes them alike, and a second mechanism
  for text later would have to be reconciled with this one.
- **Recovering the replacement from `actual` in the consumer.** A consumer
  would have to know which cells are quoted, which are fallbacks and how a
  table escapes. The core knows; the consumer should not guess.

## Consequences

- An image is accepted in one action, and so is any text cell whose type can
  say how the oath writes it.
- For text, accepting makes the software's output the promise without anyone
  having written it. The code action works on one cell a person is looking at.
  The MCP tool can accept a whole oath, which is why it reports every
  replacement it made. The diff under version control is the review.
- Every port's run-result writer emits `replacement`, and the wire corpus
  (`conformance/run-results/expected.json`) pins it. Every port's built-in
  parameter types gain a `format`, which changes mismatch messages only where
  the fallback rendering differed from the oath's notation.
- Accepting needs a run result, so it needs a run by a test-framework adapter.
  The website's in-browser runner has no files to copy (ADR 0023, open
  question 8).

## Implementation

- `conformance/bundles/39-replacement` pins, cell by cell, which mismatches
  have a `replacement` and what it is. It caught one port marking an
  unformatted string parameter as not a fallback.
- `conformance/run-results/expected.json` has a cell with the field.
- Core: `accept.ts` (`planAccept`, `applyEdits`). Server: `accept.ts`, the
  `accept_mismatch` MCP tool, and the two code actions. The file-system port
  gained `copy`.

## Open questions

1. **Groups** (ADR 0020). A result under `.varar/<group>/` and the full run's
   result can disagree about the same cell. Which does the code action use:
   the newest, or the one the diagnostic came from?
2. **Expected-to-fail examples.** Their mismatches are recorded too. Accepting
   one makes the example pass, which then fails as "expected to fail".
   Probably skipped, with that reason.
3. **Rows returned as records** check only some columns. Accepting can only
   touch the cells the run compared, which is right, but worth a test.
4. **A longer text in a table cell** widens the column for one row. Whether
   accept pads the other rows or leaves that to a formatter is undecided; this
   ADR says it leaves it.
5. **A script-friendly way in.** Nothing here accepts from CI or a shell.
