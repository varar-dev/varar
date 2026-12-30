import { comparator, steps } from '@varar/varar'

const { sensor } = steps()

sensor('It looks like this:', () => 'square')

const bytes = new TextEncoder().encode('square')

// Registered first, and still not the one a PNG gets.
comparator('image/*', () => ({
  summary: 'compared by image/*',
  actual: { mediaType: 'image/gif', bytes },
}))

comparator('image/png', () => ({
  summary: 'compared by image/png',
  actual: { mediaType: 'image/png', bytes },
}))
