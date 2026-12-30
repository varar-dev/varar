# ADR 0023 — An image is a slot, and the project compares it

- **Status:** Proposed (TypeScript spike landed; other ports deferred)
- **Date:** 2026-12-30
- **Deciders:** Aslak Hellesøy
- **Tags:** spec, parsing, comparison, run-results, cross-language
- **Related:** [ADR 0014](0014-run-results-are-a-cross-port-contract.md) (the
  run result gains a field); [ADR 0022](0022-a-paragraph-is-an-example.md) (an
  image joins the blocks that continue an example);
  [ADR 0016](0016-reuse-is-a-link.md) (the other block that is only a link)

## Context

A sensor returns a value and the core compares it with what the oath says. What
the oath can say today is text: an inline parameter, a table, a doc string.

Some promises are pictures. A chart, a rendered label, a generated avatar, a
screenshot. Markdown already has a way to show one, and a reader of the oath
would rather see the picture than a hash of it.

Two things make an image different from a table cell:

- **Varar cannot compare it.** Equality of two images is a decision (exact
  bytes, exact pixels, a tolerance, anti-aliasing, a perceptual metric), it
  depends on the format, and every answer drags in an image library. None of
  that belongs in a pure core, in eight languages.
- **`expected X but was Y` says nothing.** A person needs to see the image the
  sensor made, and where it differs.

## Decision

### An image block attaches to the step before it

A paragraph that is nothing but one Markdown image is an **image block**:

```markdown
Sales were 3, 5 and 2. The chart looks like this:

![Three blue bars, 3, 5 and 2 units tall](bar-chart.png)
```

It attaches to the last step of the block before it, exactly as a table or a
doc string does, and it is that step's trailing **slot**:

- The handler receives it as its last argument, as an `ImageReference`. A
  stimulus can use it as input ("Upload this photo:").
- For a sensor it is the last comparison slot. The slot rules do not change:
  one slot, the return is the image; with parameters as well, a positional
  array whose last element is the image. Returning nothing is a
  `ReturnShapeError`, as for any slot.
- A step has at most one trailing block: a table, a doc string or an image.

An image with words around it, an image on a line of a longer paragraph, and
an image in a table cell are content, as before. An image block with no
candidate before it (straight after a heading or `---`) is an orphan
attachment, also as a table is.

An image block is the fourth block Markdown forces into a block of its own, so
it joins the three of ADR 0022: **a matching paragraph after an image block
continues the open example.**

### The project compares; Varar ships no comparator

The core declares a port and the project implements it:

```ts
type Comparator = (expected: ImageReference, actual: unknown) =>
  ImageMismatch | undefined | Promise<ImageMismatch | undefined>
```

A project registers comparators **in its step files, in its own language**,
keyed by media type:

```ts
import { comparator } from '@varar/varar'

comparator('image/png', async (expected, actual) => { … })
```

- A key is a media type (`image/png`) or a whole type (`image/*`). The exact
  type wins over the wildcard.
- One comparator per key for the whole project. A second one is an error when
  the registry is built, with both locations, like a duplicate parameter type.
- A sensor followed by an image whose media type has no comparator fails with a
  `ComparatorError` that names the media type and says how to register one.
- Tolerances, ignored regions and the like are the comparator's own, fixed
  where it is registered. The oath says nothing about them.

### The target is a file beside the oath

An image block's target must be a **relative path to a file in the project**,
such as `./images/welcome.png` or `../shared/logo.png`. It is resolved against
the oath's own location.

The project is scoped by the config file: the file must be a sibling of
`varar.config.json` or below it. That directory is already what oath paths,
`varar.lock` and `.varar/` are relative to, so no new notion of a root is
needed.

- The image is versioned with the oath that shows it. The promise and the
  picture change in the same commit.
- A tool can write to it. Accepting a new image means replacing a file.
- A run needs no network, and never depends on what a server returns today.

Anything else is an error that fails the step the image follows: a URL with a
scheme (`https:`, `data:`, `file:`), a protocol-relative `//host/…`, a path
from the root (`/…`), and a relative path that climbs above
`varar.config.json` (`../../elsewhere.png` from an oath one directory down).

An oath can itself sit above the config file (`docs` globs may reach
`../shared/*.md`). An image beside such an oath is outside the project too,
and is refused.

### The media type comes from the file name

The core has one fixed extension table (`png`, `jpg`/`jpeg`, `gif`, `webp`,
`avif`, `svg`, `bmp`, `tif`/`tiff`), the same in every port. No file is opened
and nothing is sniffed, so the answer is the same everywhere and known when
the oath is planned. A target whose extension says nothing fails the step it
follows.

### The comparator does the reading

Varar hands over a reference and the sensor's return value, untouched:

```ts
type ImageReference = {
  target: string      // as written in the oath
  path: string        // the file, as the shell located it
  mediaType: string
  alt: string
  title?: string
}
```

- The core resolves the target against the oath's own path, giving a path
  relative to the workspace root. That is string arithmetic; the core does not
  know where the workspace is. The shell does, and says so through a new
  `resolveImage` port on the executor: on a filesystem `path` is absolute.
- Nothing checks that the file exists. A missing image is the comparator's to
  report, normally as a mismatch, so that the first run of a new example
  produces the image to accept.
- The comparator decodes the file. Varar hands over a location, not bytes: it
  would otherwise read every image a stimulus never looks at.
- `actual` is whatever the sensor returned: bytes, a stream, a path, a URL, a
  canvas. The comparator and the project's sensors agree on that between
  themselves.

### A mismatch is one cell, with artifacts

A comparator answers nothing when the two are equal, and otherwise:

```ts
type ImageMismatch = {
  actual: string                       // "412 of 9000 pixels differ"
  artifacts?: ReadonlyArray<Artifact>  // what shows the difference
}
type Artifact = { role: string; mediaType: string; bytes: Uint8Array }
```

The image is **one cell**. The core turns the answer into an ordinary
`CellDiff` (column `image`, `expected` the target as written, `actual` the
comparator's line, span the target in the image block) and throws the same
`CellMismatchError` as for every other cell. Everything that already renders a
cell mismatch (the test framework's diff, the editor squiggle, the run result)
works unchanged.

`role` is `actual`, `diff`, or a word of the comparator's own (lower-case
letters, digits, hyphens; unique within one answer).

### Artifacts are files beside the run result

The run result (ADR 0014) names each artifact on the failed cell:

```json
"cells": [{
  "from": 290, "to": 303,
  "actual": "128 of 4480 pixels differ",
  "artifacts": [
    { "role": "actual", "mediaType": "image/png",
      "path": ".varar/artifacts/varar/bar-chart.md/9-actual.png" },
    { "role": "diff", "mediaType": "image/png",
      "path": ".varar/artifacts/varar/bar-chart.md/9-diff.png" }
  ]
}]
```

- `path` is relative to the directory `oathPath` is relative to.
- The core decides the path, purely:
  `.varar/artifacts/<oathPath>/<line>-<role>.<extension>`, with the line of the
  image's target and the extension from the same table. The shell writes the
  bytes there. Deterministic names mean a re-run overwrites.
- `artifacts` is optional and additive. A consumer that does not know it reads
  the result as before.

This is what gives "a nice way to see the diff": an editor or the website has
the expected image (the target, in the oath), the actual one and the diff as
three files, anchored to the image's span, and can show them side by side,
swipe between them or overlay them. A terminal gets the paths in the error
message.

### Accepting an image replaces the file

A missing or outdated image is a failure, and the `actual` artifact is what the
image should become. Because the target is always a file in the repository,
**accepting** it is always possible and always the same act: copy the artifact
over the target. An editor code action, a command, or an update flag on the run
can each do that; which of them exist is open (see below). A plain run never
writes the image.

## Alternatives rejected

- **Varar compares images itself.** Needs an image library in every port and
  one answer to "equal". Neither exists.
- **Inline images as expression parameters.** Several images in one sentence,
  but a parameter is matched by a regular expression against the sentence, and
  an image in running prose reads badly. A block mirrors the table and the doc
  string.
- **Any link is a slot** (`[report](report.pdf)` as well). The comparator port
  is already keyed by media type and is not specific to images, so this stays
  open, but a link-only paragraph to a `.md` is a reference block (ADR 0016)
  and other links in prose are common. Not without a use case.
- **The sensor compares and throws.** Needs no new concept, but then every
  project invents its own artifact naming and nothing can render a diff.
- **A parameter-type-style comparison.** A parameter type with a `compare`
  would also replace deep equality for text values, which nobody asked for.
- **Comparators in `varar.config.json`.** The config would have to name code
  in eight languages and the config reader would load it.
- **An external command as comparator.** One comparator for all ports, but a
  process per image, and the sensor's value would have to be a file.
- **The shell loads both sides into bytes.** Simpler comparators, but then
  Varar owns fetching, streaming and decoding in every port, and a sensor could
  no longer return a canvas or a URL.
- **Media type in the Markdown** (the image title). The title belongs to the
  reader. An unknown extension is rare enough to be an error.
- **Tolerance in the Markdown.** It is the same for every image of a kind, and
  it is not part of the promise a reader cares about.
- **Artifacts as data URIs in the run result.** Self-contained, and megabytes.
- **A new error kind for images.** Every consumer of `cells` would need a
  second branch for something that is, to them, one more cell.
- **Remote images** (`https:`), and inline ones (`data:`). An earlier draft of
  this ADR passed any target through to the comparator. A remote image is not
  versioned with the oath, cannot be written to when it is accepted, and makes
  a run depend on the network; a `data:` URI is unreadable in the source. With
  them gone the comparator gets a file path instead of a URI it must dispatch
  on, and the media type is a file extension and nothing else.
- **Paths from the root** (`/assets/logo.png`). GitHub resolves them against
  the repository root, other renderers against other roots. A relative path
  means one thing everywhere.

## Implementation

The TypeScript spike:

- **Scanner** (`scanner.ts`): a paragraph whose whole text is
  `![alt](target "title")` becomes an `image` block (`alt`, `target`,
  `targetSpan`, `title`). The destination has no whitespace or parentheses, or
  sits in `<…>`.
- **Structurer**: an `image` attaches to the open candidate like a table or a
  fence, else it is an orphan attachment.
- **Plan**: `PlannedStep.image` carries the target, the workspace-relative
  `path` (absent when the target is not a relative file), the media type
  (`media-type.ts`) and the comparator resolved from the registry, the way a
  step carries its definition.
- **Registry**: `Registry.comparators`; `buildRegistry` takes them and rejects
  a malformed key or a duplicate.
- **Execute**: the image is pushed as the trailing argument; for a sensor,
  `compareImage` (`comparator.ts`) asks the comparator and builds the cell.
  `ExecutePorts.resolveImage` is the new port.
- **Failure**: `toFailure` names the artifact paths; `failureArtifacts` gives
  the shell the same paths with their bytes.
- **`@varar/varar`**: `comparator(mediaType, compare)`.
- **`@varar/vitest`**: the plugin inlines the project directory; the runtime
  resolves image paths against it to absolute paths, and the failing example
  writes its artifacts (the bytes cannot cross to the reporter, whose channel
  is JSON) and appends their paths to the error message.
- **Dogfood**: `examples/typescript-vitest/varar/bar-chart.md`, with a PNG
  comparator built on `pixelmatch` and `pngjs` in the project's own step files.

A plan artifact (`toPlanArtifact`) includes a step's `image` without the
comparator, so a conformance bundle can pin the parsing and the resolution.

## Consequences

- **Breaking in one narrow case.** An image-only paragraph straight after a
  matching paragraph was prose that ended the example. It is now that step's
  slot: a sensor there must return an image and the project needs a comparator,
  and the next matching paragraph continues the example. Measured on
  2026-12-30: no such paragraph exists in the 36 conformance bundles, in
  `examples/`, or in the website's content. To keep an image as illustration,
  put a prose sentence or a `---` between the step and the image, or put the
  image on a line of a paragraph.
- **The promise is the link, not the pixels, as far as drift goes.**
  `varar.lock` records paragraphs. Replacing the image file changes no
  paragraph, so it is not drift; it is a comparison that passes or fails.
- **The run result's `sourceHash` does not cover the image.** A consumer can
  tell that the oath changed since the run, not that the image did.
- **Ports deferred.** Until a port implements this, an image block after a
  step is a prose paragraph there. No conformance corpus pins any of it yet,
  which by this repository's own rule means it will drift; see below.

## Open questions

1. **Corpora.** A bundle for the image block (AST, plan, a mismatch trace with
   a comparator the bundle's step file registers), a `registry/` case for the
   duplicate and malformed keys, and the `artifacts` field in
   `run-results/expected.json`. They turn every other port red, so they land
   with the first second port, or with a per-port skip list.
2. **Plan-time diagnostics.** "Not a file in the project", "no comparator for this
   media type" and "unknown extension" are known when the oath is planned. As
   diagnostics the editor would show them without a run. The spike raises them
   when the step runs.
3. **Accepting.** Which of the three exist: a code action, a command, an update
   flag (`VARAR_UPDATE` already accepts drift). A flag makes the green run and
   the rewritten image the same event, so it should at least say which files it
   wrote. None is built.
4. **Showing the diff.** The language server and the website read `artifacts`
   but render nothing yet.
5. **Stale artifacts.** A later green run rewrites the result, which then
   points at nothing, but the files stay under `.varar/artifacts/`. Who deletes
   them, and when, given that a filtered run must not delete another oath's?
6. **Groups** (ADR 0020). A group's result goes under `.varar/<group>/`; the
   artifact path does not include the group, so two levels overwrite each
   other's artifacts.
7. **Artifacts as paths.** A comparator that already has files on disk (a
   Playwright screenshot) has to read them back into bytes. `path` as an
   alternative to `bytes` would avoid that.
8. **The browser.** The website's runner has no filesystem; `resolveImage`
   defaults to the workspace-relative path and artifacts are dropped.
9. **Escaping.** A Markdown destination is a URL, so a file name with a space
   is written `<my chart.png>` or `my%20chart.png`. The spike handles the
   first and does not decode the second.
10. **The other ports' API.** `comparator(media_type, fn)` in Python and Ruby
   is direct. Java and .NET need a functional interface and a value type for
   the answer; Rust and Go need a decision on what `actual: unknown` is.
