import { readFile } from 'node:fs/promises'
import { comparator } from '@varar/varar'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

// Varar compares no images itself. This is the project's comparator for PNG:
// it reads the image the oath points at, takes the bytes a sensor returned,
// and counts the pixels that differ. When they do, it hands back the image
// the sensor drew and a picture of the difference; Varar writes both under
// .varar/artifacts/ and names them in the run result.
comparator('image/png', async (expected, actual) => {
  if (!(actual instanceof Uint8Array)) {
    throw new Error('a sensor followed by a PNG must return the bytes of a PNG')
  }
  const artifacts = [{ role: 'actual', mediaType: 'image/png', bytes: actual }]
  const baseline = await read(expected.uri)
  if (baseline === undefined) return { actual: 'an image, but there is none in the oath yet', artifacts }

  const want = PNG.sync.read(Buffer.from(baseline))
  const got = PNG.sync.read(Buffer.from(actual))
  if (want.width !== got.width || want.height !== got.height) {
    return { actual: `${got.width}×${got.height} pixels, not ${want.width}×${want.height}`, artifacts }
  }
  const diff = new PNG({ width: want.width, height: want.height })
  const differing = pixelmatch(want.data, got.data, diff.data, want.width, want.height)
  if (differing === 0) return
  return {
    actual: `${differing} of ${want.width * want.height} pixels differ`,
    artifacts: [...artifacts, { role: 'diff', mediaType: 'image/png', bytes: PNG.sync.write(diff) }],
  }
})

// The oath can point at a file beside it, or anywhere a URL reaches.
async function read(uri: string): Promise<Uint8Array | undefined> {
  if (uri.startsWith('file:')) return readFile(new URL(uri)).catch(() => undefined)
  const response = await fetch(uri)
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined
}
