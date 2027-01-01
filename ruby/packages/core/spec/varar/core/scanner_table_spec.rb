# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # Port of the table cases of scanner.test.ts.
    ::RSpec.describe Scanner, 'table' do
      def kinds(source)
        described_class.scan(source).map { |b| b.class.name.split('::').last }
      end

      def rows(table)
        table.rows.map(&:cells)
      end

      # GFM makes the outer pipes optional; a row without them is still a row (#250).
      it 'reads rows that omit the leading and trailing pipe' do
        source = [
          '| year | days |',
          '|------|------|',
          '| 2023 | 365  |',
          '| 2024 | 366',
          '2025 | 365 |',
          '1900 | 999',
          '  | 2000 | 366  |'
        ].join("\n")
        expect(kinds(source)).to eq(['Table'])
        expect(rows(described_class.scan(source).first)).to eq(
          [%w[2023 365], %w[2024 366], %w[2025 365], %w[1900 999], %w[2000 366]]
        )
      end

      [
        "year | days\n--- | ---\n2023 | 365",
        "| year | days\n|---|---\n| 2023 | 365",
        "year | days |\n---|---|\n2023 | 365 |",
        "  | year | days |\n  |---|---|\n  | 2023 | 365 |"
      ].each do |source|
        it "reads header and delimiter rows that omit their outer pipes: #{source.inspect}" do
          expect(kinds(source)).to eq(['Table'])
          table = described_class.scan(source).first
          expect(table.header.cells).to eq(%w[year days])
          expect(rows(table)).to eq([%w[2023 365]])
        end
      end

      ["some text\n---", "a | b\n---", "a | b | c\n--- | ---", "- a | b\n--- | ---"].each do |source|
        it "reads no table where the dashes are no matching delimiter row: #{source.inspect}" do
          expect(kinds(source)).not_to include('Table')
        end
      end

      it 'ends the paragraph above a table without outer pipes' do
        expect(kinds("these years:\nyear | days\n--- | ---\n2023 | 365")).to eq(%w[Paragraph Table])
      end

      # ADR 0012: a paragraph hugging a table is a table row, per GFM.
      it 'reads a line directly under a table as a row' do
        source = "| n |\n|---|\n| 7 |\nThen it works.\n\nAfter."
        expect(kinds(source)).to eq(%w[Table Paragraph])
        expect(rows(described_class.scan(source).first)).to eq([['7'], ['Then it works.']])
      end

      ['# h', '- item', '1. item', '> quote', '```', '---', '<!-- @tag -->'].each do |following|
        it "ends the table at another block without a blank line: #{following}" do
          blocks = described_class.scan("| n |\n|---|\n| 7 |\n#{following}")
          expect(blocks.length).to eq(2)
          expect(rows(blocks.first)).to eq([['7']])
        end
      end

      {
        'hello world' => ['hello world'],
        '| only one' => ['only one'],
        '  🎉 | bb |  ' => ['🎉', 'bb'],
        '|| a ||' => ['', 'a', ''],
        '|' => ['']
      }.each do |source, expected|
        it "removes at most one pipe from each end of a row: #{source.inspect}" do
          idx = Offsets.index(source)
          cells, spans = TableCells.parse_row_cells(source, 0, idx)
          expect(cells).to eq(expected)
          expect(spans.map { |s| Offsets.slice_at(idx, s.start_offset, s.end_offset) }).to eq(expected)
        end
      end
    end
  end
end
