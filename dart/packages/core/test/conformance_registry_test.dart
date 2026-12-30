// The registry conformance corpus (conformance/registry/README.md). For every
// case, in name order: build a registry with the pure core's buildRegistry
// from the case's parameter types (identity parse) then its steps (a handler
// that does nothing). When the case's `error` is null the build must succeed;
// otherwise it must fail with exactly that message.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

import 'support.dart';

List<File> caseFiles() => [
  for (final e in Directory('${bundlesDir().parent.path}/registry/cases').listSync())
    if (e is File && e.path.endsWith('.json')) e,
]..sort((a, b) => a.path.compareTo(b.path));

Registry build(Map<String, Object?> c) => buildRegistry(
  parameterTypes: [
    for (final t in (c['parameterTypes']! as List).cast<Map<String, Object?>>())
      ParameterTypeDefinition(
        name: t['name']! as String,
        regexp: t['regexp']! as String,
        parse: (groups) => groups.first,
        sourceFile: t['sourceFile']! as String,
        sourceLine: t['sourceLine']! as int,
      ),
  ],
  steps: [
    for (final s in (c['steps']! as List).cast<Map<String, Object?>>())
      StepDefinition(
        expression: s['expression']! as String,
        expressionSourceFile: s['sourceFile']! as String,
        expressionSourceLine: s['sourceLine']! as int,
        handler: (state, args) => null,
        kind: StepKind.values.byName(s['kind']! as String),
      ),
  ],
  // Absent in the cases that are not about comparators (ADR 0023).
  comparators: [
    for (final m in ((c['comparators'] as List?) ?? const []).cast<Map<String, Object?>>())
      ComparatorRegistration(
        mediaType: m['mediaType']! as String,
        compare: (expected, returned) => null,
        sourceFile: m['sourceFile']! as String,
        sourceLine: m['sourceLine']! as int,
      ),
  ],
);

void main() {
  // Zero cases would pass by defining no test.
  test('the corpus is not empty', () {
    expect(caseFiles(), isNotEmpty);
  });

  for (final file in caseFiles()) {
    final name = file.uri.pathSegments.last.replaceAll('.json', '');
    test('registry case — $name', () {
      final c = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
      final expected = c['error'] as String?;
      if (expected == null) {
        expect(build(c).steps.map((s) => s.expression), [
          for (final s in (c['steps']! as List).cast<Map<String, Object?>>()) s['expression'],
        ]);
        return;
      }
      String? message;
      try {
        build(c);
      } on RegistryError catch (e) {
        message = e.message;
      }
      expect(message, expected);
    });
  }
}
