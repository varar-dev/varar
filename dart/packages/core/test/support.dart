import 'dart:convert';
import 'dart:io';

import 'package:varar_core/varar_core.dart';

/// The shared corpus, found by walking up from the package directory.
Directory bundlesDir() {
  var dir = Directory.current.absolute;
  while (true) {
    final candidate = Directory('${dir.path}/conformance/bundles');
    if (candidate.existsSync()) return candidate;
    if (dir.parent.path == dir.path) throw StateError('conformance/bundles not found');
    dir = dir.parent;
  }
}

List<String> bundleNames() => [
  for (final e in bundlesDir().listSync())
    if (e is Directory) e.uri.pathSegments.lastWhere((s) => s.isNotEmpty),
]..sort();

Object? golden(String bundle, String artifact) =>
    jsonDecode(File('${bundlesDir().path}/$bundle/golden/$artifact').readAsStringSync());

/// A bundle's example.md plus the workspace of every `.md` beside it, parsed
/// under their bare file names so `./shared.md` resolves the same in every port.
(Doc, OathWorkspace) bundleDocs(String bundle) {
  final files = [
    for (final e in Directory('${bundlesDir().path}/$bundle').listSync())
      if (e is File && e.path.endsWith('.md')) e,
  ]..sort((a, b) => a.path.compareTo(b.path));
  final docs = [for (final f in files) parse(f.uri.pathSegments.last, f.readAsStringSync())];
  return (docs.firstWhere((d) => d.path == 'example.md'), buildWorkspace(docs));
}
