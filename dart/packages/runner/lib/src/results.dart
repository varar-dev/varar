import 'dart:convert';
import 'dart:io';

import 'package:varar_core/varar_core.dart';

// Persists run results for the language server (ADR 0014) — the shell half of
// the contract the core builds the payload for. Lives in the runner so every
// Dart adapter feeds the same writer.

/// `<root>/.varar/<oathPath>.json` — the file the language server watches.
String resultFilePath(String root, String oathPath) =>
    [root, '.varar', ...'$oathPath.json'.split('/')].join(Platform.pathSeparator);

/// One oath's results, examples in DOCUMENT order. A test framework's own
/// order is whatever it scheduled; the file is a cross-port contract read by
/// tools that diff runs, so the order is stated here rather than inherited.
OathResults buildOathResults(
  String oathPath,
  String source,
  List<ExampleResult> examples, [
  Map<String, String> referencedSources = const {},
]) {
  final ordered = [...examples]..sort((a, b) {
    final byLine = (a.lines.isEmpty ? 0 : a.lines.first) - (b.lines.isEmpty ? 0 : b.lines.first);
    return byLine != 0 ? byLine : a.name.compareTo(b.name);
  });
  final documents = [
    for (final path in referencedSources.keys.toList()..sort())
      ReferencedDocument(path: path, sourceHash: hashSource(referencedSources[path]!)),
  ];
  return OathResults(
    oathPath: oathPath,
    sourceHash: hashSource(source),
    documents: documents,
    examples: ordered,
  );
}

/// Write one oath's results: 2-space indent plus a trailing newline. Returns
/// the path written.
String writeOathResults(String root, OathResults results) {
  final out = File(resultFilePath(root, results.oathPath));
  out.parent.createSync(recursive: true);
  out.writeAsStringSync('${const JsonEncoder.withIndent('  ').convert(results.toJson())}\n');
  return out.path;
}

/// Accumulates each oath's example results across a run, then writes them.
/// Passing oaths are written too: a stale file would keep a diagnostic on
/// screen that the run has just cleared.
final class ResultsCollector {
  final _sources = <String, String>{};
  final _examples = <String, List<ExampleResult>>{};
  final _documents = <String, Map<String, String>>{};

  void record(
    String oathPath,
    String source,
    ExampleResult result, [
    Map<String, String> referencedSources = const {},
  ]) {
    _sources[oathPath] = source;
    (_examples[oathPath] ??= []).add(result);
    (_documents[oathPath] ??= {}).addAll(referencedSources);
  }

  /// Write every oath held, and forget them. Write errors are ignored on
  /// purpose: a read-only workspace must not fail a run whose results are
  /// otherwise fine — the editor simply shows nothing for it.
  void flush(String root) {
    for (final oathPath in _sources.keys) {
      try {
        writeOathResults(
          root,
          buildOathResults(
            oathPath,
            _sources[oathPath]!,
            _examples[oathPath]!,
            _documents[oathPath] ?? const {},
          ),
        );
      } on FileSystemException {
        // see above
      }
    }
    _sources.clear();
    _examples.clear();
    _documents.clear();
  }
}
