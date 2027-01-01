import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

// Port of the table cases of scanner.test.ts.

List<String> _kinds(String source) => [for (final b in scan(source)) '${b.runtimeType}'];

List<List<String>> _rows(Block table) => [for (final r in (table as Table).rows) r.cells];

void main() {
  // GFM makes the outer pipes optional; a row without them is still a row (#250).
  test('table rows may omit the leading and trailing pipe', () {
    final blocks = scan(
      [
        '| year | days |',
        '|------|------|',
        '| 2023 | 365  |',
        '| 2024 | 366',
        '2025 | 365 |',
        '1900 | 999',
        '  | 2000 | 366  |',
      ].join('\n'),
    );
    expect(blocks, hasLength(1));
    expect(_rows(blocks.single), [
      ['2023', '365'],
      ['2024', '366'],
      ['2025', '365'],
      ['1900', '999'],
      ['2000', '366'],
    ]);
  });

  for (final source in [
    'year | days\n--- | ---\n2023 | 365',
    '| year | days\n|---|---\n| 2023 | 365',
    'year | days |\n---|---|\n2023 | 365 |',
    '  | year | days |\n  |---|---|\n  | 2023 | 365 |',
  ]) {
    test('header and delimiter rows may omit their outer pipes: $source', () {
      expect(_kinds(source), ['Table']);
      final table = scan(source).single as Table;
      expect(table.header.cells, ['year', 'days']);
      expect(_rows(table), [
        ['2023', '365'],
      ]);
    });
  }

  for (final source in [
    'some text\n---',
    'a | b\n---',
    'a | b | c\n--- | ---',
    '- a | b\n--- | ---',
  ]) {
    test('text above dashes that are no matching delimiter row is not a table: $source', () {
      expect(_kinds(source), isNot(contains('Table')));
    });
  }

  test('a table without outer pipes ends the paragraph above it', () {
    expect(_kinds('these years:\nyear | days\n--- | ---\n2023 | 365'), ['Paragraph', 'Table']);
  });

  // ADR 0012: a paragraph hugging a table is a table row, per GFM.
  test('a line directly under a table is a row', () {
    const source = '| n |\n|---|\n| 7 |\nThen it works.\n\nAfter.';
    expect(_kinds(source), ['Table', 'Paragraph']);
    expect(_rows(scan(source).first), [
      ['7'],
      ['Then it works.'],
    ]);
  });

  for (final next in ['# h', '- item', '1. item', '> quote', '```', '---', '<!-- @tag -->']) {
    test('another block ends the table without a blank line: $next', () {
      final blocks = scan('| n |\n|---|\n| 7 |\n$next');
      expect(blocks, hasLength(2));
      expect(_rows(blocks.first), hasLength(1));
    });
  }

  const rows = {
    'hello world': ['hello world'],
    '| only one': ['only one'],
    '  🎉 | bb |  ': ['🎉', 'bb'],
    '|| a ||': ['', 'a', ''],
    '|': [''],
  };
  for (final MapEntry(key: source, value: expected) in rows.entries) {
    test('a row loses at most one pipe at each end: $source', () {
      final parsed = parseRowCells(source, 0, lineIndex(source));
      expect(parsed.cells, expected);
      expect([
        for (final s in parsed.cellSpans) source.substring(s.startOffset, s.endOffset),
      ], expected);
    });
  }
}
