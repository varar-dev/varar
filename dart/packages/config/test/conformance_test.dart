// The config conformance corpus (conformance/config/cases): a case with an
// expect-error.txt must fail to load; any other must project to its golden,
// compared by content.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar_config/varar_config.dart';

Directory casesDir() {
  var dir = Directory.current.absolute;
  while (true) {
    final candidate = Directory('${dir.path}/conformance/config/cases');
    if (candidate.existsSync()) return candidate;
    if (dir.parent.path == dir.path) throw StateError('conformance/config/cases not found');
    dir = dir.parent;
  }
}

void main() {
  final cases =
      casesDir().listSync().whereType<Directory>().toList()
        ..sort((a, b) => a.path.compareTo(b.path));

  test('the corpus is there', () => expect(cases, hasLength(greaterThanOrEqualTo(8))));

  for (final dir in cases) {
    final name = dir.uri.pathSegments.lastWhere((s) => s.isNotEmpty);
    test(name, () {
      if (File('${dir.path}/expect-error.txt').existsSync()) {
        expect(() => readConfig(dir.path), throwsA(isA<ConfigError>()));
        return;
      }
      final golden = jsonDecode(File('${dir.path}/golden.json').readAsStringSync());
      expect(jsonDecode(jsonEncode(readConfig(dir.path).toJson())), golden);
    });
  }
}
