// The run-result payload: `.varar/<oath>.json` IS a serialized [OathResults]
// (ADR 0014). `toJson` fixes the field names, their order, and which members
// are absent rather than null — the wire format conformance/run-results pins.

/// One mismatched CELL as a source-offset range plus the runtime value.
final class CellFailure {
  const CellFailure({
    required this.from,
    required this.to,
    required this.actual,
    this.replacement,
    this.mediaType,
    this.difference,
  });
  final int from;
  final int to;
  final String actual;

  /// The exact text to put between [from] and [to] for the cell to pass (ADR
  /// 0024). Null when the producer cannot say it in the oath's notation, and
  /// for a file, which is accepted by copying it.
  final String? replacement;

  /// Set when the actual side is a file (ADR 0023): [actual] is then its path,
  /// relative to the directory the oath path is relative to.
  final String? mediaType;

  /// How the two sides differ.
  final CellDifference? difference;

  Map<String, Object?> toJson() => {
    'from': from,
    'to': to,
    'actual': actual,
    if (replacement != null) 'replacement': replacement,
    if (mediaType != null) 'mediaType': mediaType,
    if (difference != null) 'difference': difference!.toJson(),
  };
}

/// How a cell's two sides differ: in words, and optionally as a file (a
/// picture of the difference between two images).
final class CellDifference {
  const CellDifference({required this.summary, this.path, this.mediaType});
  final String summary;
  final String? path;
  final String? mediaType;

  Map<String, Object?> toJson() => {
    'summary': summary,
    if (path != null) 'path': path,
    if (mediaType != null) 'mediaType': mediaType,
  };
}

/// What failed: a step's failure, or a release error (ADR 0021). A release
/// error has no step and no source span, so its `line` is the example's first
/// line and it has no `cells`, `anchor` or `docPath`.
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
    this.releaseFailures = const [],
  }) : skipped = false;

  /// An example the run did not run: it picked a group (ADR 0020) the example
  /// is not in. It has neither a failure nor release failures.
  const ExampleResult.skipped({required this.name, required this.lines})
    : passed = false,
      skipped = true,
      failure = null,
      releaseFailures = const [];

  final String name;

  /// Whether the example was skipped, being outside the run's group.
  final bool skipped;

  /// Whether the example's steps passed. Its `status` is `failed` also when
  /// only releasing its state failed.
  final bool passed;

  /// 1-based source lines of this example's steps.
  final List<int> lines;

  /// What failed in the example's steps. Null when they passed — also when
  /// only releasing the state failed.
  final ExampleFailure? failure;

  /// Errors raised while releasing the example's state (ADR 0021), reported in
  /// addition to [failure], never instead of it. Empty when there were none.
  final List<ExampleFailure> releaseFailures;

  Map<String, Object?> toJson() => {
    'name': name,
    'status':
        skipped
            ? 'skipped'
            : passed && failure == null && releaseFailures.isEmpty
            ? 'passed'
            : 'failed',
    'lines': lines,
    if (failure != null) 'failure': failure!.toJson(),
    if (releaseFailures.isNotEmpty)
      'releaseFailures': [for (final f in releaseFailures) f.toJson()],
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
    this.group,
  });
  static const version = 3;

  /// The group the run picked with `VARAR_GROUP` (ADR 0020). Null when it ran
  /// every example.
  final String? group;

  /// POSIX separators, relative to the project root.
  final String oathPath;
  final String sourceHash;

  /// Every OTHER document this run's steps came from (ADR 0016).
  final List<ReferencedDocument> documents;
  final List<ExampleResult> examples;

  Map<String, Object?> toJson() => {
    'version': version,
    if (group != null) 'group': group,
    'oathPath': oathPath,
    'sourceHash': sourceHash,
    if (documents.isNotEmpty) 'documents': [for (final d in documents) d.toJson()],
    'examples': [for (final e in examples) e.toJson()],
  };
}
