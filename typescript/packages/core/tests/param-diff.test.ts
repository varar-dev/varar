import { expect, test } from 'vitest'
import { compareParams } from '../src/param-diff.ts'
import { spanFromOffsets } from '../src/span.ts'

const span = (s: number, e: number) =>
  spanFromOffsets('I should have 3 cukes in my big belly', s, e)

test('all elements equal → no mismatch', () => {
  const diffs = compareParams([3, 'big'], [3, 'big'], [span(14, 15), span(31, 34)], ['3', 'big'])
  expect(diffs).toEqual([])
})

test('one mismatching element → that cell alone, labelled by its position', () => {
  const diffs = compareParams(
    ['3', 'small'],
    ['3', 'big'],
    [span(14, 15), span(31, 34)],
    ['3', 'big'],
  )
  expect(diffs).toEqual([
    {
      label: 'cell 2',
      span: span(31, 34),
      expected: { value: 'big', text: 'big' },
      actual: { value: 'small', text: 'small', fallback: true },
    },
  ])
})

test('object actuals compare structurally across references', () => {
  expect(compareParams([{ iso: 'NO' }], [{ iso: 'NO' }], [span(0, 2)], ['NO'])).toEqual([])
})

test('a mismatching object actual renders as JSON, not [object Object]', () => {
  const money = { currency: 'GBP', value: 2.6 }
  const diffs = compareParams([money], [{ currency: 'GBP', value: 2.55 }], [span(0, 5)], ['£2.55'])
  expect(diffs[0]?.expected.text).toBe('£2.55')
  expect(diffs[0]?.actual).toEqual({
    value: money,
    text: '{"currency":"GBP","value":2.6}',
    fallback: true,
  })
})

test('the parameter type format renders the actual in document notation', () => {
  const format = (v: unknown) => `£${(v as { value: number }).value.toFixed(2)}`
  const diffs = compareParams(
    [{ currency: 'GBP', value: 2.6 }],
    [{ currency: 'GBP', value: 2.55 }],
    [span(0, 5)],
    ['£2.55'],
    [format],
  )
  expect(diffs[0]?.expected.text).toBe('£2.55')
  expect(diffs[0]?.actual.text).toBe('£2.60')
  // The oath's own notation, so not a fallback rendering.
  expect(diffs[0]?.actual.fallback).toBeUndefined()
})

test('a throwing format falls through to the generic rendering', () => {
  const format = () => {
    throw new Error('boom')
  }
  const diffs = compareParams([{ a: 1 }], [{ a: 2 }], [span(0, 1)], ['x'], [format])
  expect(diffs[0]?.actual).toEqual({ value: { a: 1 }, text: '{"a":1}', fallback: true })
})

test('format never affects the verdict', () => {
  const format = () => 'same'
  expect(compareParams([1], [1], [span(0, 1)], ['2'], [format])).toEqual([])
  const diffs = compareParams([1], [2], [span(0, 1)], ['2'], [format])
  expect(diffs[0]?.expected.text).toBe('2')
  expect(diffs[0]?.actual.text).toBe('same')
})

test('each side carries the value that was compared, for an adapter’s structural differ', () => {
  const diffs = compareParams([4], [3], [span(14, 15)], ['3'])
  expect(diffs[0]?.expected.value).toBe(3)
  expect(diffs[0]?.actual.value).toBe(4)
})
