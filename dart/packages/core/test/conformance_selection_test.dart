// The selection conformance corpus (conformance/selection/README.md). For
// every case, in name order: run selectExamples on its selector and examples.
// When the case's `error` is null the selected examples, written
// `oathPath<TAB>key`, must equal `selected` in order; otherwise selecting must
// fail with exactly that message.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

import 'support.dart';

final class _Example implements SelectableExample {
  _Example(Map<String, Object?> json)
    : oathPath = json['oathPath']! as String,
      key = json['key']! as String,
      tags = List.unmodifiable((json['tags']! as List).cast<String>());
  @override
  final String oathPath;
  @override
  final String key;
  @override
  final List<String> tags;
}

ResolvedSelector _selector(Map<String, Object?> json) => switch (json['select']) {
  'glob' => GlobSelector((json['oathPaths']! as List).cast<String>()),
  'file' => FileSelector(path: json['path']! as String, text: json['text']! as String),
  'tag' => TagSelector((json['tags']! as List).cast<String>()),
  final other => throw ArgumentError('unknown selector $other'),
};

List<File> caseFiles() => [
  for (final e in Directory('${bundlesDir().parent.path}/selection/cases').listSync())
    if (e is File && e.path.endsWith('.json')) e,
]..sort((a, b) => a.path.compareTo(b.path));

void main() {
  // Zero cases would pass by defining no test.
  test('the corpus is not empty', () {
    expect(caseFiles(), isNotEmpty);
  });

  for (final file in caseFiles()) {
    final name = file.uri.pathSegments.last.replaceAll('.json', '');
    test('selection case — $name', () {
      final c = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
      final examples = [
        for (final e in (c['examples']! as List).cast<Map<String, Object?>>()) _Example(e),
      ];
      final selector = _selector(c['selector']! as Map<String, Object?>);
      final expected = c['error'] as String?;
      if (expected == null) {
        expect(
          selectExamples(selector, examples).map((e) => '${e.oathPath}\t${e.key}').toList(),
          c['selected'],
        );
        return;
      }
      expect(
        () => selectExamples(selector, examples),
        throwsA(isA<SelectionError>().having((e) => e.message, 'message', expected)),
      );
    });
  }
}
