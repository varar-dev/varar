// The media type of an image block's target (ADR 0023), told from the file
// name alone: no file is opened and nothing is sniffed, so every port answers
// the same and the answer is known at plan time.

const BY_EXTENSION: ReadonlyArray<readonly [extension: string, mediaType: string]> = [
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['svg', 'image/svg+xml'],
  ['bmp', 'image/bmp'],
  ['tif', 'image/tiff'],
  ['tiff', 'image/tiff'],
]

// An image block's target is a file beside the oath: a relative path, so the
// image is versioned with the oath that shows it and a tool can write to it.
// A URL (`https:`, `data:`, `//host/…`) and a path from the root (`/…`) are not.
export function isRelativeFile(target: string): boolean {
  return target !== '' && !/^([a-z][a-z0-9+.-]*:|\/|\\)/i.test(target)
}

// Undefined when the extension is missing or not in the table.
export function mediaTypeOf(target: string): string | undefined {
  const name = target.slice(target.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return undefined
  const extension = name.slice(dot + 1).toLowerCase()
  return BY_EXTENSION.find(([e]) => e === extension)?.[1]
}

// The file extension an artifact of this media type is written with: the first
// one the table lists for it, or `bin`.
export function extensionOf(mediaType: string): string {
  return BY_EXTENSION.find(([, m]) => m === mediaType.toLowerCase())?.[0] ?? 'bin'
}
