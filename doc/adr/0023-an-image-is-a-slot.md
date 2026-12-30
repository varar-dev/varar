# ADR 0023 — An image is a slot, and the project compares it

- **Status:** Proposed (implemented in every port)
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

### A cell mismatch has two typed sides

Adding images showed that the type every comparison ended in had grown by
accretion: `expected` and `actual` as display strings, `expectedValue` and
`actualValue` beside them for one of the paths, a `formatted` flag saying which
pair to prefer, and an `ok` flag every caller filtered on. An image would have
added a list of artifacts with free-form roles. It is replaced by one generic
shape:

```ts
type CellMismatch<T = unknown> = {
  label: string            // 'score', 'cell 2', 'doc string', 'image'
  span: Span               // where the cell is in the oath
  expected: Side<T>
  actual: Side<T>
  difference?: Difference  // how they differ, when there is more to say
}

// what is there, and how the oath writes it
type Side<T> = { value: T; text: string; fallback?: true }

type Difference = { summary: string; file?: FileContent }
type FileContent = { path: string; mediaType: string; bytes: Uint8Array }
```

- **`value` is what was compared, `text` is that value in the oath's
  notation.** On the expected side `text` is what the oath says; on the actual
  side it is what the oath would have to say to pass. `fallback` marks a text
  that is only a best-effort rendering (a parameter whose type has no
  `format`), which is when a test framework's structural differ should be
  given the values instead.
- **A mismatch is a mismatch.** The comparisons answer only the cells that
  differ, so there is no `ok`.
- **What `T` is:**

  | cell | `T` | `value` | `text` |
  | --- | --- | --- | --- |
  | table cell, header-bound row | `string` | the cell | the same |
  | parameter | what the type parses | the parsed value | the matched text; `format(value)` |
  | doc string | `string` | the content | the content, quoted |
  | image | a file | path and media type | the path |

### For an image, both sides are files

The expected side is the file the oath points at. The actual side is **a file
too**: the image the sensor made, written beside the run result. So `actual`
means for an image what it means for every other cell: what the oath would
have to hold for the comparison to pass. Nothing is bolted on.

A comparator answers nothing when the two are equal, and otherwise:

```ts
type ImageMismatch = {
  summary: string            // "412 of 9000 pixels differ"
  actual: ImageContent       // the image the sensor made
  difference?: ImageContent  // a picture of where they differ
}
type ImageContent = { mediaType: string; bytes: Uint8Array }
```

`actual` is required: a comparator has decoded the sensor's image to compare
it, and without it there is nothing to accept. The core turns the answer into
a `CellMismatch` (label `image`, span the target in the image block) and
throws the same `CellMismatchError` as for every other cell:

```
image: expected bar-chart.png but was .varar/artifacts/varar/bar-chart.md/9-actual.png (128 of 4480 pixels differ)
```

### The files are beside the run result

The core decides where the two files go, purely, and the shell writes them:
`.varar/artifacts/<oathPath>/<line>-actual.<extension>` and
`…-difference.<extension>`, with the line of the image's target and the
extension from the media-type table. Deterministic names mean a re-run
overwrites.

In the run result (ADR 0014) the failed cell reads like any other, with two
optional additions:

```json
"cells": [{
  "from": 290, "to": 303,
  "actual": ".varar/artifacts/varar/bar-chart.md/9-actual.png",
  "mediaType": "image/png",
  "difference": {
    "summary": "128 of 4480 pixels differ",
    "path": ".varar/artifacts/varar/bar-chart.md/9-difference.png",
    "mediaType": "image/png"
  }
}]
```

- `mediaType` on a cell says that `actual` is the path of a file, not text.
  Paths are relative to the directory `oathPath` is relative to.
- `difference` is not specific to images: any cell may one day say how its two
  sides differ.
- Both are optional and additive, so the format stays at version 3. A consumer
  that does not know them shows the path as the actual value.

This is what gives "a nice way to see the diff": an editor or the website has
the expected image (the target, in the oath), the actual one and the picture
of the difference as three files, anchored to the image's span, and can show
them side by side, swipe between them or overlay them.

### The wire says `label`

The conformance trace (`golden/trace.json`) named a mismatched cell by
`column`, which a parameter, a doc string and an image are not. It is `label`
now, in the goldens and in every port's projection. Each port's own in-memory
type keeps its shape until the port takes up this ADR.

### Accepting an image replaces the file

A missing or outdated image is a failure, and the actual file is what the
image should become. Because the target is always a file in the repository,
**accepting** it is always possible and always the same act: copy that file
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
- **Files as data URIs in the run result.** Self-contained, and megabytes.
- **A new error kind for images.** Every consumer of `cells` would need a
  second branch for something that is, to them, one more cell.
- **A list of artifacts on the cell**, each with a role (`actual`, `diff`, or
  the comparator's own word). The first draft of this ADR. It made the image
  the one cell whose `actual` was not its actual value, and left roles for
  consumers to interpret.
- **A union of cell kinds** (text, value, image), each with only its own
  fields. Every consumer would switch on the kind to read what all of them
  have: a label, a place, and two sides.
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

The TypeScript reference:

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
- **Cells** (`cell-diff.ts`, `param-diff.ts`, `doc-string-diff.ts`):
  `CellDiff` is `CellMismatch<T>`, and `compareRow`, `compareTable` and
  `compareParams` answer mismatches only.
- **Execute**: the image is pushed as the trailing argument; for a sensor,
  `compareImage` (`comparator.ts`) asks the comparator and builds the cell.
  `ExecutePorts.resolveImage` is the new port.
- **Failure**: `toFailure` writes `mediaType` and `difference` on the cell;
  `producedFiles` gives the shell the files to write.
- **`@varar/varar`**: `comparator(mediaType, compare)`.
- **`@varar/vitest`**: the plugin inlines the project directory; the runtime
  resolves image paths against it to absolute paths, and the failing example
  writes the produced files (the bytes cannot cross to the reporter, whose
  channel is JSON).
- **Dogfood**: `examples/typescript-vitest/varar/bar-chart.md`, with an SVG
  comparator in the project's own step files. The chart is an SVG so that every
  port's example can draw the same file with string formatting and compare it
  exactly: image libraries differ too much between languages for one PNG
  baseline to mean the same thing in all of them.
- **Corpora**: bundles `37-image-comparison` and `38-comparator-wildcard`, whose
  comparators decode nothing and open nothing; `registry/cases/comparator-*` and
  `duplicate-comparator*`; and two examples in `run-results/expected.json`.

A plan artifact (`toPlanArtifact`) includes a step's `image` without the
comparator, so a conformance bundle can pin the parsing and the resolution.

### The other ports

Every port has the same core: the image block, the media type table, the
comparator registry with its two errors, `PlannedStep.image`, the
`resolveImage` port, the two-sided `CellMismatch`, and `mediaType` and
`difference` in the run result. Each adapter resolves an image's path against
the project directory and writes the produced files when it writes the run
result. What differs is how a language says it:

| Port | Registering | The image a step takes | What a sensor returns for it | "Same image" |
|---|---|---|---|---|
| TypeScript | `comparator('image/png', fn)` | last argument, optional | anything | `undefined` |
| Python | `@comparator("image/png")` | last argument | anything | `None` |
| Ruby | `comparator('image/png') { \|expected, returned\| … }` in the `steps` block | last argument | anything | `nil` |
| Dart | `..comparator('image/png', fn)` | last argument, optional | `Object?` | `null` |
| Java | `steps.comparator("image/png", fn)` | `dev.varar.Image`, last argument | `Object` | `Optional.empty()` |
| Kotlin | `comparator("image/png") { expected, returned -> … }` | `dev.varar.kotlin.Image`, last argument | `Any?` | `null` |
| C# | `s.Comparator("image/png", fn)` | `ImageReference` (a `Value`), last argument | a `Value`, or any object in `Value.Opaque` | `null` |
| Go | `s.Comparator("image/png", fn)` | `varar.Image`, last argument | any type | `nil` |
| Rust | `s.comparator("image/png", fn)` | `varar::Image`, last argument | any `Any + Send + Sync`, downcast by the comparator | `Ok(None)` |

In the typed ports the sensor's return for an image slot is the one value the
port does not constrain: only the project's comparator knows what it is. Go,
Rust and C# carry it through the core as an opaque value.

Every sample project in `examples/` runs the same `bar-chart.md` against the
same `bar-chart.svg`, with the SVG comparator written in its own language.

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

1. **Plan-time diagnostics.** "Not a file in the project", "no comparator for this
   media type" and "unknown extension" are known when the oath is planned. As
   diagnostics the editor would show them without a run. Every port raises them
   when the step runs.
2. **Accepting.** Which of the three exist: a code action, a command, an update
   flag (`VARAR_UPDATE` already accepts drift). A flag makes the green run and
   the rewritten image the same event, so it should at least say which files it
   wrote. None is built.
3. **Showing the diff.** The language server and the website render nothing
   yet. The terminal names the actual file, not the picture of the difference.
4. **Stale files.** A later green run rewrites the result, which then points
   at nothing, but the files stay under `.varar/artifacts/`. Who deletes them,
   and when, given that a filtered run must not delete another oath's?
5. **Groups** (ADR 0020). A group's result goes under `.varar/<group>/`; the
   produced files' paths do not include the group, so two levels overwrite
   each other's.
6. **Content as a path.** A comparator that already has files on disk (a
   Playwright screenshot) has to read them back into bytes. A path as an
   alternative to `bytes` would avoid that.
7. **`difference` for text.** A long doc string could carry a line diff as its
   `difference`. Nothing produces one.
8. **The browser.** The website's runner has no filesystem; `resolveImage`
   defaults to the workspace-relative path and produced files are dropped.
9. **Escaping.** A Markdown destination is a URL, so a file name with a space
   is written `<my chart.png>` or `my%20chart.png`. The ports handle the
   first and does not decode the second.
