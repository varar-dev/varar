# Run-result wire format

One fixture, `expected.json`, holding a known `OathResults` payload. Every port
builds that same value in its own types, serializes it, and compares the parsed
result — deep equality, not bytes.

## What this pins, and why it is separate from `bundles/`

`bundles/*/golden/trace.json` already pins what a failure *contains* across
ports: its `anchor`, `cells`, `line` and `message` are compared for every
bundle. That is the semantics of a failure.

This corpus pins the **shape of the file the language server reads**:

- field names — `oathPath`, not `oath_path`;
- optional members **absent**, never `null`: a passing example has no `failure`
  key, a failure with no cells has no `cells` key;
- the value types — `lines` an array of numbers, `anchor` an object of two
  offsets.

Not pinned, deliberately: key order, indentation, escaping, trailing newline.
Those belong to whichever writer produced the file. A port is free to emit
`\u00A3` where another emits `£` — both parse to the same string, and the LSP
reads the same payload.

## The value every port builds

Nine examples, one per branch of the writer:

1. **passed** — no `failure` key at all.
2. **failed with a mismatch** — `cells` and `anchor` both present, a `£` in the
   name and a `\n` in the message.
3. **failed by throwing** — `failure` present, `cells` and `anchor` both absent.
4. **failed inside a referenced section** (ADR 0016) — `failure.docPath` names
   the oath the failing step was *written* in, and every offset in that failure
   (`line`, `cells`, `anchor`) is into **that** document, not this one. Its hash
   is the `documents` entry at the top level. `lines` holds only this oath's own
   lines: a spliced step contributes none, because its line is not in this file.

5. **passed its steps, failed its release** (ADR 0021) — `status: failed`
   with **no** `failure` key, and one `releaseFailures` entry whose `line` is
   the example's first line and which has no `cells` or `anchor`.
6. **failed a step and its release** — the step's `failure` stays, and the
   release errors sit beside it in `releaseFailures`, in release order.
7. **skipped** (ADR 0020) — the run picked a group this example is not in:
   `status: skipped`, with neither `failure` nor `releaseFailures`.

8. **an image that differs, with a picture of the difference** (ADR 0023) —
   the cell's `actual` is the path of the file the returned image was written
   to, `mediaType` is present to say so, and `difference` holds a `summary` and
   the `path` and `mediaType` of the picture.
9. **an image that differs, with no picture** — `difference` holds a `summary`
   alone; `path` and `mediaType` are absent from it, not `null`.

The payload also carries the top-level `group` (ADR 0020): the group the run
picked with `VARAR_GROUP`. A run that picked none has no `group` key, and
writes to `.varar/<oath>.json`; a group run writes to
`.varar/<group>/<oath>.json`.

Number 4 was the reason for `version: 2`. A consumer that places a failure
in the oath named by `oathPath` without checking `docPath` will underline
whatever text happens to sit at those offsets — which is why the field is
pinned here rather than left to each port. Numbers 5 and 6 are the reason for
`version: 3`: a `failed` example without a `failure` is new, and a consumer
that assumes one would drop the example. Number 7 and `group` arrived in the
same unreleased version: a consumer that knows only `passed` and `failed`
would misread a skipped example as one of them. Numbers 8 and 9 add optional
members to a cell and change nothing else, so the version stays 3: a consumer
that does not know them shows the path where it showed a value.

`stack` is fixed to `<stack>` here. On disk it is runtime-shaped (a V8 stack, a
JVM trace, a rendered Rust location) and no consumer parses it — but it is part
of the payload, so the fixture carries it.

## Regenerating

TypeScript is the reference implementation: `expected.json` is what
`JSON.stringify(results, null, 2) + "\n"` produces there. If the payload ever
changes deliberately, change it in TypeScript first, regenerate, and let the
other ports go red until they follow.
