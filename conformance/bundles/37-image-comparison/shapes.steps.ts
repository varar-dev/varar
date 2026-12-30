import { comparator, steps } from '@varar/varar'

const { stimulus, sensor } = steps(() => ({ shape: '' }))

const CORNERS: Readonly<Record<string, number>> = { circle: 0, triangle: 3, square: 4 }
const bytes = (text: string) => new TextEncoder().encode(text)

stimulus('I draw a {emph}', (_state, shape) => ({ shape }))

// The image block is the handler's last argument.
stimulus('I trace this:', (_state, image) => ({ shape: image.alt }))

// One slot, the image: the return IS the drawing.
sensor('It looks like this:', (state) => state.shape)
sensor('As a bitmap it looks like this:', (state) => state.shape)
sensor('As a photo it looks like this:', (state) => state.shape)

// Two slots: the parameter, then the image.
sensor('It has {int} corners and looks like this:', (state) => [CORNERS[state.shape], state.shape])

// A slot with nothing returned for it.
sensor('I forget what it looks like:', () => undefined)

// No picture of the difference.
comparator('image/svg+xml', (expected, drawn) => {
  if (drawn === expected.alt) return undefined
  return {
    summary: `a ${drawn}, not a ${expected.alt}`,
    actual: { mediaType: 'image/svg+xml', bytes: bytes(String(drawn)) },
  }
})

// With a picture of the difference.
comparator('image/png', (expected, drawn) => {
  if (drawn === expected.alt) return undefined
  return {
    summary: `a ${drawn}, not a ${expected.alt}`,
    actual: { mediaType: 'image/png', bytes: bytes(String(drawn)) },
    difference: { mediaType: 'image/png', bytes: bytes(`${expected.alt} / ${drawn}`) },
  }
})
