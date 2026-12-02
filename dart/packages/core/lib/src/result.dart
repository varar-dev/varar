// The run-result payload: `.varar/<oath>.json` IS a serialized [OathResults]
// (ADR 0014). `toJson` fixes the field names, their order, and which members
// are absent rather than null — the wire format conformance/run-results pins.

/// One mismatched CELL as a source-offset range plus the runtime value.
final class CellFailure {
  const CellFailure({required this.from, required this.to, required this.actual});
  final int from;
  final int to;
  final String actual;

  Map<String, Object?> toJson() => {'from': from, 'to': to, 'actual': actual};
}

final class ExampleFailure {
  const ExampleFailure({
    required this.line,
    required this.message,
    required this.stack,
    this.cells = const [],
    this.anchor,
    this.docPath,
  });
  final int line;
  final String message;
  final String stack;

  /// Every mismatched cell; empty when the failure is not a mismatch.
  final List<CellFailure> cells;

  /// Where the failure points, as `(from, to)` offsets, `to` exclusive.
  final (int, int)? anchor;

  /// The document `line`, `cells` and `anchor` are offsets INTO, when the
  /// failing step was spliced in from another oath (ADR 0016).
  final String? docPath;

  Map<String, Object?> toJson() => {
    'line': line,
    'message': message,
    'stack': stack,
    if (cells.isNotEmpty) 'cells': [for (final c in cells) c.toJson()],
    if (anchor case (final from, final to)) 'anchor': {'from': from, 'to': to},
    if (docPath != null) 'docPath': docPath,
  };
}

final class ExampleResult {
  const ExampleResult({
    required this.name,
    required this.passed,
    required this.lines,
    this.failure,
  });
  final String name;
  final bool passed;

  /// 1-based source lines of this example's steps.
  final List<int> lines;
  final ExampleFailure? failure;

  Map<String, Object?> toJson() => {
    'name': name,
    'status': passed ? 'passed' : 'failed',
    'lines': lines,
    if (failure != null) 'failure': failure!.toJson(),
  };
}

final class ReferencedDocument {
  const ReferencedDocument({required this.path, required this.sourceHash});
  final String path;
  final String sourceHash;

  Map<String, Object?> toJson() => {'path': path, 'sourceHash': sourceHash};
}

final class OathResults {
  const OathResults({
    required this.oathPath,
    required this.sourceHash,
    required this.examples,
    this.documents = const [],
  });
  static const version = 2;

  /// POSIX separators, relative to the project root.
  final String oathPath;
  final String sourceHash;

  /// Every OTHER document this run's steps came from (ADR 0016).
  final List<ReferencedDocument> documents;
  final List<ExampleResult> examples;

  Map<String, Object?> toJson() => {
    'version': version,
    'oathPath': oathPath,
    'sourceHash': sourceHash,
    if (documents.isNotEmpty) 'documents': [for (final d in documents) d.toJson()],
    'examples': [for (final e in examples) e.toJson()],
  };
}
