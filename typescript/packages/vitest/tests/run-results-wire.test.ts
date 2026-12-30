import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { OathResults } from '@varar/core'
import { expect, test } from 'vitest'

// The cross-port wire format of .varar/<oathPath>.json (ADR 0014). Every port
// builds this same value; the parsed result must match — see
// conformance/run-results/README.md for what that pins and why the bundle
// goldens don't cover it.
const EXPECTED = resolve(import.meta.dirname, '../../../../conformance/run-results/expected.json')

const results: OathResults = {
  version: 3,
  // The run picked a group (ADR 0020). Absent from a run that ran everything.
  group: 'browser',
  oathPath: 'varar/library.md',
  sourceHash: 'fnv1a:1622dfca',
  documents: [{ path: 'varar/shared/loans.md', sourceHash: 'fnv1a:2f0e1d3c' }],
  examples: [
    { name: 'Maya borrowed *Emma*, due back on June 1, 2026', status: 'passed', lines: [3, 4] },
    {
      name: 'Ben borrowed *Dune* for £2.50 & kept it',
      status: 'failed',
      lines: [13, 14],
      failure: {
        line: 14,
        message: 'expected £2.50 but was £3.00\nand the library <refused>',
        stack: '<stack>',
        cells: [{ from: 71, to: 77, actual: '£3.00', replacement: '£3.00' }],
        anchor: { from: 60, to: 90 },
      },
    },
    {
      name: 'Noor borrowed *Kindred*',
      status: 'failed',
      lines: [8, 9],
      failure: { line: 9, message: 'expected the library to refuse', stack: '<stack>' },
    },
    {
      // A failure inside a section this oath referenced (ADR 0016): every
      // offset here is into varar/shared/loans.md, named by `docPath` and
      // hashed in `documents`. `lines` holds only this oath's own lines — the
      // spliced step contributes none.
      name: 'An overdue loan blocks a new one',
      status: 'failed',
      lines: [20],
      failure: {
        line: 6,
        message: 'expected 3 but was 2',
        stack: '<stack>',
        cells: [{ from: 41, to: 42, actual: '2' }],
        anchor: { from: 41, to: 42 },
        docPath: 'varar/shared/loans.md',
      },
    },
    {
      // Every step passed, but releasing the state failed (ADR 0021): `failed`
      // with no `failure`, only `releaseFailures`. A release error has no step,
      // so its `line` is the example's first line and it has no offsets.
      name: 'Kai borrowed *Beloved*',
      status: 'failed',
      lines: [24, 25],
      releaseFailures: [{ line: 24, message: 'the server did not stop', stack: '<stack>' }],
    },
    {
      // A step failed AND release failed: the step's failure stays `failure`,
      // and the release error is reported beside it, never instead of it.
      name: 'Ida borrowed *Middlemarch*',
      status: 'failed',
      lines: [28],
      failure: { line: 28, message: 'expected the library to agree', stack: '<stack>' },
      releaseFailures: [
        { line: 28, message: 'the page did not close', stack: '<stack>' },
        { line: 28, message: 'the server did not stop', stack: '<stack>' },
      ],
    },
    {
      // Not in the picked group (ADR 0020): it did not run, so it has neither
      // `failure` nor `releaseFailures`.
      name: 'Lea borrowed *Persuasion*',
      status: 'skipped',
      lines: [31, 32],
    },
    {
      // An image that differs (ADR 0023). `actual` is the path of the file the
      // returned image was written to, which `mediaType` says; `difference`
      // says how the two differ, and names a picture of it when there is one.
      name: 'The reading room looks like this',
      status: 'failed',
      lines: [35, 37],
      failure: {
        line: 35,
        message:
          'image: expected varar/images/reading-room.png but was .varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)',
        stack: '<stack>',
        cells: [
          {
            from: 120,
            to: 162,
            actual: '.varar/artifacts/varar/library.md/37-actual.png',
            mediaType: 'image/png',
            difference: {
              summary: '128 of 4480 pixels differ',
              path: '.varar/artifacts/varar/library.md/37-difference.png',
              mediaType: 'image/png',
            },
          },
        ],
        anchor: { from: 120, to: 162 },
      },
    },
    {
      // A difference with no picture of it: `difference` holds a summary alone.
      name: 'The floor plan looks like this',
      status: 'failed',
      lines: [41, 43],
      failure: {
        line: 41,
        message:
          'image: expected varar/images/floor-plan.svg but was .varar/artifacts/varar/library.md/43-actual.svg (the files differ)',
        stack: '<stack>',
        cells: [
          {
            from: 200,
            to: 240,
            actual: '.varar/artifacts/varar/library.md/43-actual.svg',
            mediaType: 'image/svg+xml',
            difference: { summary: 'the files differ' },
          },
        ],
        anchor: { from: 200, to: 240 },
      },
    },
  ],
}

test('the run-result wire format matches the cross-port fixture', () => {
  // What the reporter writes, compared by CONTENT: the file has to SAY the same
  // thing in every port — field names, the shapes, and an optional member absent
  // rather than null. How a port's writer spaces or escapes it is its own affair.
  if (process.env.VARAR_UPDATE_GOLDENS === '1') {
    writeFileSync(EXPECTED, `${JSON.stringify(results, null, 2)}\n`)
  }
  expect(JSON.parse(JSON.stringify(results, null, 2))).toEqual(
    JSON.parse(readFileSync(EXPECTED, 'utf8')),
  )
})
