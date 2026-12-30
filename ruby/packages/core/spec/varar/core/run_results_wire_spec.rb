# frozen_string_literal: true

require 'json'
require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # The cross-port wire format of .varar/<oath_path>.json (ADR 0014). Every port
    # builds this same value; the parsed result must match — see
    # conformance/run-results/README.md for what that pins, and why the bundle
    # goldens don't cover it.
    ::RSpec.describe Results do
      let(:expected_path) do
        File.expand_path('../../../../../../conformance/run-results/expected.json', __dir__)
      end

      let(:results) do
        OathResults.new(
          version: 3,
          group: 'browser',
          oath_path: 'varar/library.md',
          source_hash: 'fnv1a:1622dfca',
          documents: [
            ReferencedDocument.new(path: 'varar/shared/loans.md', source_hash: 'fnv1a:2f0e1d3c')
          ],
          examples: [
            ExampleResult.new(
              name: 'Maya borrowed *Emma*, due back on June 1, 2026',
              status: 'passed', lines: [3, 4], failure: nil
            ),
            ExampleResult.new(
              name: 'Ben borrowed *Dune* for £2.50 & kept it',
              status: 'failed', lines: [13, 14],
              failure: ExampleFailure.new(
                line: 14,
                message: "expected £2.50 but was £3.00\nand the library <refused>",
                stack: '<stack>',
                cells: [CellFailure.new(from: 71, to: 77, actual: '£3.00', replacement: '£3.00')],
                anchor: AnchorRange.new(from: 60, to: 90)
              )
            ),
            ExampleResult.new(
              name: 'Noor borrowed *Kindred*',
              status: 'failed', lines: [8, 9],
              failure: ExampleFailure.new(
                line: 9, message: 'expected the library to refuse', stack: '<stack>'
              )
            ),
            # A failure inside a section this oath referenced (ADR 0016): every
            # offset is into varar/shared/loans.md, named by doc_path and hashed
            # in documents. lines holds only this oath's own lines.
            ExampleResult.new(
              name: 'An overdue loan blocks a new one',
              status: 'failed', lines: [20],
              failure: ExampleFailure.new(
                line: 6, message: 'expected 3 but was 2', stack: '<stack>',
                cells: [CellFailure.new(from: 41, to: 42, actual: '2')],
                anchor: AnchorRange.new(from: 41, to: 42),
                doc_path: 'varar/shared/loans.md'
              )
            ),
            # Its steps passed and releasing its state failed (ADR 0021): no
            # failure, only release_failures, on the example's first line.
            ExampleResult.new(
              name: 'Kai borrowed *Beloved*',
              status: 'failed', lines: [24, 25],
              release_failures: [
                ExampleFailure.new(line: 24, message: 'the server did not stop', stack: '<stack>')
              ]
            ),
            # Its step failed AND releasing failed: both, the failure first.
            ExampleResult.new(
              name: 'Ida borrowed *Middlemarch*',
              status: 'failed', lines: [28],
              failure: ExampleFailure.new(line: 28, message: 'expected the library to agree', stack: '<stack>'),
              release_failures: [
                ExampleFailure.new(line: 28, message: 'the page did not close', stack: '<stack>'),
                ExampleFailure.new(line: 28, message: 'the server did not stop', stack: '<stack>')
              ]
            ),
            # The run picked a group this example is not in (ADR 0020): it did
            # not run, and has neither failure nor release_failures.
            ExampleResult.new(name: 'Lea borrowed *Persuasion*', status: 'skipped', lines: [31, 32]),
            # An image that differs (ADR 0023): the cell's actual side is a file
            # the run produced, and so is the picture of the difference.
            ExampleResult.new(
              name: 'The reading room looks like this',
              status: 'failed', lines: [35, 37],
              failure: ExampleFailure.new(
                line: 35,
                message: 'image: expected varar/images/reading-room.png but was ' \
                         '.varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)',
                stack: '<stack>',
                cells: [CellFailure.new(
                  from: 120, to: 162, actual: '.varar/artifacts/varar/library.md/37-actual.png',
                  media_type: 'image/png',
                  difference: CellDifference.new(
                    summary: '128 of 4480 pixels differ',
                    path: '.varar/artifacts/varar/library.md/37-difference.png', media_type: 'image/png'
                  )
                )],
                anchor: AnchorRange.new(from: 120, to: 162)
              )
            ),
            # A difference in words alone.
            ExampleResult.new(
              name: 'The floor plan looks like this',
              status: 'failed', lines: [41, 43],
              failure: ExampleFailure.new(
                line: 41,
                message: 'image: expected varar/images/floor-plan.svg but was ' \
                         '.varar/artifacts/varar/library.md/43-actual.svg (the files differ)',
                stack: '<stack>',
                cells: [CellFailure.new(
                  from: 200, to: 240, actual: '.varar/artifacts/varar/library.md/43-actual.svg',
                  media_type: 'image/svg+xml',
                  difference: CellDifference.new(summary: 'the files differ')
                )],
                anchor: AnchorRange.new(from: 200, to: 240)
              )
            )
          ]
        )
      end

      it 'matches the cross-port fixture' do
        # By CONTENT: the file has to SAY the same thing in every port — field
        # names, the shapes, and an optional member absent rather than null.
        written = "#{JSON.pretty_generate(described_class.to_wire(results))}\n"
        expect(JSON.parse(written)).to eq(JSON.parse(File.read(expected_path, encoding: 'UTF-8')))
      end
    end
  end
end
