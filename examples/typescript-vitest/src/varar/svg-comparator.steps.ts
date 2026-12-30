import { readFile } from 'node:fs/promises'
import { comparator } from '@varar/varar'

// Varar compares no images itself. This is the project's comparator for SVG:
// it reads the image the oath points at and compares it, as text, with the SVG
// a sensor returned. When they differ it hands back what the sensor drew;
// Varar writes that under .varar/artifacts/ and names it in the run result.
comparator('image/svg+xml', async (expected, returned) => {
  if (typeof returned !== 'string') {
    throw new Error('a sensor followed by an SVG must return the SVG as text')
  }
  const actual = { mediaType: 'image/svg+xml', bytes: new TextEncoder().encode(returned) }
  const baseline = await readFile(expected.path, 'utf8').catch(() => undefined)
  if (baseline === undefined) return { summary: 'there is no such image yet', actual }
  if (baseline === returned) return

  const want = baseline.split('\n')
  const got = returned.split('\n')
  const line = got.findIndex((text, i) => text !== want[i])
  return { summary: `differs from line ${(line < 0 ? got.length : line) + 1}`, actual }
})
