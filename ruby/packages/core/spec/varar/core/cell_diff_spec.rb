# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # Translated from cell-diff.test.ts: the #114 record rule — a returned
    # record checks only the columns it has, and its keys must be columns.
    ::RSpec.describe CellDiffs do
      let(:span) do
        Span.new(start_line: 1, start_col: 1, end_line: 1, end_col: 2, start_offset: 0, end_offset: 1)
      end
      let(:checks) do
        [RowCheck.new(column: 'dice', value: '3, 3, 3, 4, 4', span: span),
         RowCheck.new(column: 'score', value: '9', span: span)]
      end
      let(:table) do
        doc = Parse.parse('t.md', "# T\n\nthese:\n\n| before | after |\n| ------ | ----- |\n" \
                                  "| var    | VAR   |\n| bdd    | BDD   |\n")
        doc.examples[0].body.find { |b| b.is_a?(Table) }
      end

      describe '.compare_row' do
        it 'checks only the returned columns, answering the cells that differ' do
          expect(described_class.compare_row({ 'score' => 9 }, checks)).to eq([])
          diffs = described_class.compare_row({ 'score' => 6 }, checks)
          expect(diffs.map { |d| [d.label, d.expected.text, d.actual.text] }).to eq([%w[score 9 6]])
        end

        it 'a returned key that is not a column is a shape error' do
          expect { described_class.compare_row({ 'score' => '9', 'nope' => 1 }, checks) }
            .to raise_error(ReturnShapeError, 'unknown column "nope"')
        end

        it 'a returned row with no column of the table is a shape error' do
          expect { described_class.compare_row({}, checks) }
            .to raise_error(ReturnShapeError, 'returned no column of the table')
        end
      end

      describe '.compare_table' do
        it 'a record checks only the columns it returns' do
          diffs = described_class.compare_table([{ 'after' => 'VAR' }, { 'after' => 'BDX' }], table)
          # Only the cell that differs is answered.
          expect(diffs.map { |d| [d.label, d.expected.text, d.actual.text] }).to eq([%w[after BDD BDX]])
        end

        it 'a record key that is not a column is a shape error' do
          returned = [{ 'after' => 'VAR' }, { 'before' => 'bdd', 'aftr' => 'BDD' }]
          expect { described_class.compare_table(returned, table) }
            .to raise_error(ReturnShapeError, 'row 1: unknown column "aftr"')
        end

        it 'a record with no column of the table is a shape error' do
          expect { described_class.compare_table([{ 'after' => 'VAR' }, {}], table) }
            .to raise_error(ReturnShapeError, 'row 1: returned no column of the table')
        end

        it 'an array row still reproduces every column' do
          expect { described_class.compare_table([['var'], ['bdd']], table) }
            .to raise_error(ReturnShapeError, 'row 0: expected 2 column(s), got 1')
        end
      end
    end
  end
end
