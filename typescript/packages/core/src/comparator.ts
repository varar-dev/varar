import type { CellDiff } from './cell-diff.ts'
import { extensionOf } from './media-type.ts'
import type { Span } from './span.ts'

// Comparing what a sensor returned with an image in the oath (ADR 0023).
//
// Varar does not know how to compare two images, or how to read one. It knows
// where the image block is, what it points at and what media type that is, and
// it asks a COMPARATOR the project registered for that media type. The
// comparator is the port; everything that touches bytes, files, the network or
// an image library is on the other side of it.

// The image block a step was written with: what a comparator gets as the
// expected side, and what the step's handler gets as its last argument.
export type ImageReference = {
  // The link destination exactly as the oath has it.
  readonly target: string
  // Where the image is: `target` itself when it has a scheme (`https:`,
  // `data:`); otherwise what the shell made of the image's path — a `file:`
  // URI on a filesystem. Nothing has checked that it exists.
  readonly uri: string
  readonly mediaType: string
  readonly alt: string
  readonly title?: string
}

// Something a comparator made to show a mismatch — the image the sensor
// returned, a visual diff. The shell writes it next to the run result, which
// names it. `role` says what it is (`actual`, `diff`, or the comparator's own
// word) and becomes part of its file name.
export type Artifact = {
  readonly role: string
  readonly mediaType: string
  readonly bytes: Uint8Array
}

// What a comparator answers when the two differ. `actual` is the one line a
// person reads where the image is ("412 of 9000 pixels differ").
export type ImageMismatch = {
  readonly actual: string
  readonly artifacts?: ReadonlyArray<Artifact>
}

// `actual` is whatever the sensor returned, untouched: bytes, a stream, a URL,
// a path, a canvas. Answer nothing when they are equal.
export type Comparator = (
  expected: ImageReference,
  actual: unknown,
  // biome-ignore lint/suspicious/noConfusingVoidType: a comparator that finds no difference returns nothing
) => ImageMismatch | undefined | void | Promise<ImageMismatch | undefined | void>

export type ComparatorRegistration = {
  // `type/subtype`, or `type/*` for every subtype not registered exactly.
  readonly mediaType: string
  readonly compare: Comparator
  readonly sourceFile?: string
  readonly sourceLine?: number
}

// The project has no comparator for an image, an image's media type cannot be
// told, or a comparator answered something that is not an answer. A mistake in
// the project's wiring, not a difference between two images.
export class ComparatorError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ComparatorError'
  }
}

const MEDIA_TYPE_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$/

export function isMediaTypePattern(pattern: string): boolean {
  return MEDIA_TYPE_PATTERN.test(pattern)
}

// The comparator for a media type: the one registered for exactly that type,
// else the one registered for `type/*`.
export function findComparator(
  comparators: ReadonlyArray<ComparatorRegistration>,
  mediaType: string,
): ComparatorRegistration | undefined {
  const wildcard = `${mediaType.slice(0, mediaType.indexOf('/'))}/*`
  return (
    comparators.find((c) => c.mediaType === mediaType) ??
    comparators.find((c) => c.mediaType === wildcard)
  )
}

// The column label an image carries in a CellDiff, so its mismatch message
// reads `image: expected chart.png but was 412 of 9000 pixels differ`.
export const IMAGE_COLUMN = 'image'

const ROLE = /^[a-z0-9][a-z0-9-]*$/

// Ask the project's comparator about one image slot. An image is ONE CELL: a
// difference is an ordinary CellDiff whose `expected` is the target as written
// and whose `actual` is the comparator's line, so the executor throws the same
// CellMismatchError as for any other cell. Null when they are equal.
export async function compareImage(
  returned: unknown,
  expected: ImageReference,
  span: Span,
  comparator: ComparatorRegistration | undefined,
): Promise<CellDiff | null> {
  if (!comparator) {
    throw new ComparatorError(
      `no comparator is registered for ${expected.mediaType} (${expected.target}): Varar compares no images itself — register one with comparator('${expected.mediaType}', …)`,
    )
  }
  const mismatch = await comparator.compare(expected, returned)
  if (mismatch === undefined || mismatch === null) return null
  if (typeof mismatch !== 'object' || typeof mismatch.actual !== 'string') {
    throw new ComparatorError(
      `the comparator for ${comparator.mediaType} must answer nothing, or { actual, artifacts? } with a string \`actual\``,
    )
  }
  const artifacts = mismatch.artifacts ?? []
  const roles = new Set<string>()
  for (const artifact of artifacts) {
    if (!ROLE.test(artifact.role)) {
      throw new ComparatorError(
        `artifact role ${JSON.stringify(artifact.role)} must be lower-case letters, digits and hyphens`,
      )
    }
    if (roles.has(artifact.role)) {
      throw new ComparatorError(`two artifacts have the role "${artifact.role}"`)
    }
    roles.add(artifact.role)
  }
  return {
    column: IMAGE_COLUMN,
    span,
    expected: expected.target,
    actual: mismatch.actual,
    ok: false,
    ...(artifacts.length > 0 ? { artifacts } : {}),
  }
}

// Where an artifact of a mismatched cell is written, relative to the workspace
// root: under `.varar/artifacts/`, in a directory named after the oath, named
// by the cell's line and the artifact's role. The run result names the same
// path, so the core decides it and the shell only writes there.
export function artifactPath(oathPath: string, span: Span, artifact: Artifact): string {
  return `.varar/artifacts/${oathPath}/${span.startLine}-${artifact.role}.${extensionOf(artifact.mediaType)}`
}
