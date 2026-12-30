import { steps } from '@varar/varar'

// Every sensor returns the WRONG value on purpose. The golden pins each
// mismatched cell's `replacement` (ADR 0024): the exact text that would make
// the cell pass, or its absence when the core cannot write one.
const { sensor } = steps(() => ({})).param('mark', /[A-Z]\d/)

sensor('The shelf holds {int} books', () => 6)

sensor('The title is {string}', () => "Dune's end")
sensor('The author is {string}', () => 'the "other" Herbert')
sensor('The motto is {string}', () => `"Fear" isn't it`)

sensor('Books of the genre {word} are here', () => 'science')

// {mark} has no format, so its text is only a rendering.
sensor('The shelf mark is {mark}', () => 'B2')

sensor('The blurb reads:', (_state, _blurb: string) => 'A girl and a sea.\n')
sensor('The dedication reads:', (_state, _dedication: string) => 'For the planners.')

// The first row's note would end the cell; the second row's is fine.
sensor('The catalogue lists:', (_state, _rows: ReadonlyArray<ReadonlyArray<string>>) => [
  ['Dune', 'first | of six'],
  ['Emma', 'a classic'],
])
