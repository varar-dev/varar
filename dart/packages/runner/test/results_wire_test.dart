// The cross-port wire format of .varar/<oathPath>.json (ADR 0014). Every port
// builds this same value in its own types; the parsed result must match —
// see conformance/run-results/README.md for what that pins.
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';
import 'package:varar_runner/varar_runner.dart';

File expectedFixture() {
  var dir = Directory.current.absolute;
  while (true) {
    final candidate = File('${dir.path}/conformance/run-results/expected.json');
    if (candidate.existsSync()) return candidate;
    if (dir.parent.path == dir.path) throw StateError('conformance/run-results not found');
    dir = dir.parent;
  }
}

const wireResults = OathResults(
  group: 'browser',
  oathPath: 'varar/library.md',
  sourceHash: 'fnv1a:1622dfca',
  documents: [ReferencedDocument(path: 'varar/shared/loans.md', sourceHash: 'fnv1a:2f0e1d3c')],
  examples: [
    ExampleResult(
      name: 'Maya borrowed *Emma*, due back on June 1, 2026',
      passed: true,
      lines: [3, 4],
    ),
    ExampleResult(
      name: 'Ben borrowed *Dune* for £2.50 & kept it',
      passed: false,
      lines: [13, 14],
      failure: ExampleFailure(
        line: 14,
        message: 'expected £2.50 but was £3.00\nand the library <refused>',
        stack: '<stack>',
        cells: [CellFailure(from: 71, to: 77, actual: '£3.00', replacement: '£3.00')],
        anchor: (60, 90),
      ),
    ),
    ExampleResult(
      name: 'Noor borrowed *Kindred*',
      passed: false,
      lines: [8, 9],
      failure: ExampleFailure(line: 9, message: 'expected the library to refuse', stack: '<stack>'),
    ),
    // A failure inside a section this oath referenced (ADR 0016): every offset
    // is into varar/shared/loans.md, named by docPath and hashed in documents.
    ExampleResult(
      name: 'An overdue loan blocks a new one',
      passed: false,
      lines: [20],
      failure: ExampleFailure(
        line: 6,
        message: 'expected 3 but was 2',
        stack: '<stack>',
        cells: [CellFailure(from: 41, to: 42, actual: '2')],
        anchor: (41, 42),
        docPath: 'varar/shared/loans.md',
      ),
    ),
    // Its steps passed, and releasing its state failed (ADR 0021): no
    // `failure`, only `releaseFailures`, on the example's first line.
    ExampleResult(
      name: 'Kai borrowed *Beloved*',
      passed: false,
      lines: [24, 25],
      releaseFailures: [
        ExampleFailure(line: 24, message: 'the server did not stop', stack: '<stack>'),
      ],
    ),
    // A step failed, and so did two releases: reported beside it, last
    // acquired first.
    ExampleResult(
      name: 'Ida borrowed *Middlemarch*',
      passed: false,
      lines: [28],
      failure: ExampleFailure(line: 28, message: 'expected the library to agree', stack: '<stack>'),
      releaseFailures: [
        ExampleFailure(line: 28, message: 'the page did not close', stack: '<stack>'),
        ExampleFailure(line: 28, message: 'the server did not stop', stack: '<stack>'),
      ],
    ),
    // The run picked a group this example is not in (ADR 0020).
    ExampleResult.skipped(name: 'Lea borrowed *Persuasion*', lines: [31, 32]),
    // An image that differs (ADR 0023): the cell's actual side is a file the
    // run produced, and so is the picture of the difference.
    ExampleResult(
      name: 'The reading room looks like this',
      passed: false,
      lines: [35, 37],
      failure: ExampleFailure(
        line: 35,
        message:
            'image: expected varar/images/reading-room.png but was '
            '.varar/artifacts/varar/library.md/37-actual.png (128 of 4480 pixels differ)',
        stack: '<stack>',
        cells: [
          CellFailure(
            from: 120,
            to: 162,
            actual: '.varar/artifacts/varar/library.md/37-actual.png',
            mediaType: 'image/png',
            difference: CellDifference(
              summary: '128 of 4480 pixels differ',
              path: '.varar/artifacts/varar/library.md/37-difference.png',
              mediaType: 'image/png',
            ),
          ),
        ],
        anchor: (120, 162),
      ),
    ),
    // A difference in words alone.
    ExampleResult(
      name: 'The floor plan looks like this',
      passed: false,
      lines: [41, 43],
      failure: ExampleFailure(
        line: 41,
        message:
            'image: expected varar/images/floor-plan.svg but was '
            '.varar/artifacts/varar/library.md/43-actual.svg (the files differ)',
        stack: '<stack>',
        cells: [
          CellFailure(
            from: 200,
            to: 240,
            actual: '.varar/artifacts/varar/library.md/43-actual.svg',
            mediaType: 'image/svg+xml',
            difference: CellDifference(summary: 'the files differ'),
          ),
        ],
        anchor: (200, 240),
      ),
    ),
  ],
);

void main() {
  late Directory root;
  setUp(() => root = Directory.systemTemp.createTempSync('varar-results'));
  tearDown(() => root.deleteSync(recursive: true));

  test('the written file matches the cross-port fixture', () {
    final written = File(writeOathResults(root.path, wireResults));
    // A group run writes beside the full run's results, not over them.
    expect(written.path, resultFilePath(root.path, 'varar/library.md', 'browser'));
    expect(
      written.path,
      endsWith(['', '.varar', 'browser', 'varar', 'library.md.json'].join(Platform.pathSeparator)),
    );
    final text = written.readAsStringSync();
    expect(jsonDecode(text), jsonDecode(expectedFixture().readAsStringSync()));
    // What the reference writer produces: 2-space indent, one trailing newline.
    expect(
      text,
      startsWith('{\n  "version": 3,\n  "group": "browser",\n  "oathPath": "varar/library.md",'),
    );
    expect(text, endsWith('\n}\n'));
  });

  test('buildOathResults hashes the sources and puts examples in document order', () {
    final results = buildOathResults(
      'a.md',
      'hello',
      const [
        ExampleResult(name: 'second', passed: true, lines: [9]),
        ExampleResult(name: 'b', passed: true, lines: [2]),
        ExampleResult(name: 'a', passed: true, lines: [2]),
      ],
      {'z.md': 'abc', 'shared.md': '# Title\n'},
    );
    expect(results.sourceHash, 'fnv1a:4f9f2cab');
    expect(results.group, isNull);
    expect(results.toJson().containsKey('group'), isFalse);
    expect([for (final e in results.examples) e.name], ['a', 'b', 'second']);
    expect(
      [for (final d in results.documents) (d.path, d.sourceHash)],
      [('shared.md', 'fnv1a:4eace75e'), ('z.md', 'fnv1a:1a47e90b')],
    );
  });

  test('a collector writes one file per oath it saw, and forgets them', () {
    final collector =
        ResultsCollector()
          ..record('varar/a.md', 'a', const ExampleResult(name: 'x', passed: true, lines: [1]))
          ..record('varar/b.md', 'b', const ExampleResult(name: 'y', passed: true, lines: [1]))
          ..flush(root.path);
    expect(File(resultFilePath(root.path, 'varar/a.md')).existsSync(), isTrue);
    expect(File(resultFilePath(root.path, 'varar/b.md')).existsSync(), isTrue);
    File(resultFilePath(root.path, 'varar/a.md')).deleteSync();
    collector.flush(root.path);
    expect(File(resultFilePath(root.path, 'varar/a.md')).existsSync(), isFalse);
  });

  test('a collector writes the files a failure produced, under the project root', () {
    const span = Span(
      startOffset: 0,
      endOffset: 9,
      startLine: 9,
      startCol: 1,
      endLine: 9,
      endCol: 10,
    );
    final mismatch = imageMismatch(
      ImageMismatch(
        'differs',
        ImageContent('image/svg+xml', Uint8List.fromList([60, 62])),
        difference: ImageContent('image/png', Uint8List.fromList([1, 2, 3])),
      ),
      const ImageReference(
        target: 'chart.svg',
        path: '/abs/varar/chart.svg',
        mediaType: 'image/svg+xml',
        alt: 'a chart',
      ),
      'varar/chart.svg',
      span,
      'varar/chart.md',
    );
    final error = CellMismatchError([mismatch]);
    expect(
      error.message,
      'image: expected chart.svg but was .varar/artifacts/varar/chart.md/9-actual.svg (differs)',
    );
    final cell = cellFailure(mismatch);
    expect(cell.toJson(), {
      'from': 0,
      'to': 9,
      'actual': '.varar/artifacts/varar/chart.md/9-actual.svg',
      'mediaType': 'image/svg+xml',
      'difference': {
        'summary': 'differs',
        'path': '.varar/artifacts/varar/chart.md/9-difference.png',
        'mediaType': 'image/png',
      },
    });
    ResultsCollector()
      ..produce(error)
      ..flush(root.path);
    final dir = [
      root.path,
      '.varar',
      'artifacts',
      'varar',
      'chart.md',
    ].join(Platform.pathSeparator);
    expect(File('$dir${Platform.pathSeparator}9-actual.svg').readAsBytesSync(), [60, 62]);
    expect(File('$dir${Platform.pathSeparator}9-difference.png').readAsBytesSync(), [1, 2, 3]);
    expect(imageResolver(root.path)('varar/chart.svg'), endsWith('chart.svg'));
  });
}
