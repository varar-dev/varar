import 'dart:convert';

import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

import 'support.dart';

// The doc stage of the shared corpus: parse only, so it needs no step fixtures
// and is gated here in the core. Registry, plan and trace are gated in
// ../conformance, which has the facade the fixtures are written against.
void main() {
  for (final bundle in bundleNames()) {
    test('doc.json — $bundle', () {
      final (doc, _) = bundleDocs(bundle);
      final actual = jsonDecode(jsonEncode(toDocArtifact(doc)));
      expect(
        deepEqual(actual, golden(bundle, 'doc.json')),
        isTrue,
        reason: const JsonEncoder.withIndent('  ').convert(actual),
      );
    });
  }
}
