import type { CellMismatch, FileContent } from './cell-diff.ts'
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
  // The image file, as the shell located it: an absolute path on a
  // filesystem. Nothing has checked that it exists.
  readonly path: string
  readonly mediaType: string
  readonly alt: string
  readonly title?: string
}

// An image as a comparator hands it back: the bytes, and what they are.
export type ImageContent = {
  readonly mediaType: string
  readonly bytes: Uint8Array
}

// What a comparator answers when the two differ:
// - `summary`: the one line a person reads ("412 of 9000 pixels differ");
// - `actual`: the image the sensor made, as a file could hold it — what the
//   image in the oath would have to be for the comparison to pass;
// - `difference`: optionally, a picture of where they differ.
export type ImageMismatch = {
  readonly summary: string
  readonly actual: ImageContent
  readonly difference?: ImageContent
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

// The label an image cell carries, so its mismatch message reads
// `image: expected chart.png but was .varar/…/9-actual.png (412 of 9000 pixels differ)`.
export const IMAGE_LABEL = 'image'

// An image, as one side of a cell: a file in the workspace. The expected side
// is the file the oath points at. The actual side is a file the run produced,
// so it carries the bytes the shell is to write there.
export type ImageFile = {
  readonly path: string
  readonly mediaType: string
  readonly bytes?: Uint8Array
}

const isContent = (value: unknown): value is ImageContent =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as ImageContent).mediaType === 'string' &&
  (value as ImageContent).bytes instanceof Uint8Array

// Ask the project's comparator about one image slot. An image is ONE CELL whose
// two sides are files: the one in the oath, and the one the sensor made, which
// the shell writes beside the run result. So a difference is an ordinary cell
// mismatch and the executor throws the same CellMismatchError as for any other
// cell. Null when they are equal.
//
// `oathPath` is the running oath's, `line` the image's: together they name the
// files a mismatch produces, so a re-run overwrites them.
export async function compareImage(
  returned: unknown,
  expected: ImageReference,
  cell: { readonly path: string; readonly span: Span },
  comparator: ComparatorRegistration | undefined,
  oathPath: string,
): Promise<CellMismatch<ImageFile> | null> {
  if (!comparator) {
    throw new ComparatorError(
      `no comparator is registered for ${expected.mediaType} (${expected.target}): Varar compares no images itself — register one with comparator('${expected.mediaType}', …)`,
    )
  }
  const mismatch = await comparator.compare(expected, returned)
  if (mismatch === undefined || mismatch === null) return null
  if (
    typeof mismatch !== 'object' ||
    typeof mismatch.summary !== 'string' ||
    !isContent(mismatch.actual) ||
    (mismatch.difference !== undefined && !isContent(mismatch.difference))
  ) {
    throw new ComparatorError(
      `the comparator for ${comparator.mediaType} must answer nothing, or { summary, actual, difference? } where \`actual\` and \`difference\` are { mediaType, bytes }`,
    )
  }
  const file = (role: string, content: ImageContent): FileContent => ({
    path: producedPath(oathPath, cell.span, role, content.mediaType),
    mediaType: content.mediaType,
    bytes: content.bytes,
  })
  const actual = file('actual', mismatch.actual)
  return {
    label: IMAGE_LABEL,
    span: cell.span,
    expected: { value: { path: cell.path, mediaType: expected.mediaType }, text: expected.target },
    actual: { value: actual, text: actual.path },
    difference: {
      summary: mismatch.summary,
      ...(mismatch.difference ? { file: file('difference', mismatch.difference) } : {}),
    },
  }
}

// Where a file a mismatched cell produced is written, relative to the workspace
// root: under `.varar/artifacts/`, in a directory named after the oath, named
// by the cell's line and what the file is. The run result names the same path,
// so the core decides it and the shell only writes there.
export function producedPath(
  oathPath: string,
  span: Span,
  role: string,
  mediaType: string,
): string {
  return `.varar/artifacts/${oathPath}/${span.startLine}-${role}.${extensionOf(mediaType)}`
}
