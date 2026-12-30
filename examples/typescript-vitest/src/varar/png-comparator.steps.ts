import { readFile } from 'node:fs/promises'
import { comparator } from '@varar/varar'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

// Varar compares no images itself. This is the project's comparator for PNG:
// it reads the image the oath points at, takes the bytes a sensor returned,
// and counts the pixels that differ. When they do, it hands back the image
// the sensor drew and a picture of the difference; Varar writes both under
// .varar/artifacts/ and names them in the run result.
comparator('image/png', async (expected, returned) => {
  if (!(returned instanceof Uint8Array)) {
    throw new Error('a sensor followed by a PNG must return the bytes of a PNG')
  }
  const actual = { mediaType: 'image/png', bytes: returned }
  const baseline = await readFile(expected.path).catch(() => undefined)
  if (baseline === undefined) return { summary: 'there is no such image yet', actual }

  const want = PNG.sync.read(baseline)
  const got = PNG.sync.read(Buffer.from(returned))
  if (want.width !== got.width || want.height !== got.height) {
    return {
      summary: `${got.width}×${got.height} pixels, not ${want.width}×${want.height}`,
      actual,
    }
  }
  const marked = new PNG({ width: want.width, height: want.height })
  const differing = pixelmatch(want.data, got.data, marked.data, want.width, want.height)
  if (differing === 0) return
  return {
    summary: `${differing} of ${want.width * want.height} pixels differ`,
    actual,
    difference: { mediaType: 'image/png', bytes: PNG.sync.write(marked) },
  }
})
