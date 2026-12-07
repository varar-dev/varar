// A group run (ADR 0020) through a real `dart test` process: runVarar reads
// VARAR_GROUP from the environment, and its results are written by a
// tearDownAll — which must still run when the group selects nothing, so every
// test in the file is declared skipped (#196).
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';

void main() {
  late Directory root;

  void write(String rel, String contents) =>
      File('${root.path}/$rel')
        ..createSync(recursive: true)
        ..writeAsStringSync(contents);

  setUp(() {
    root = Directory.systemTemp.createTempSync('varar-group-run');
    write(
      'varar.config.json',
      jsonEncode({
        'docs': {
          'include': ['varar/**/*.md'],
          'exclude': [],
        },
        'groups': {
          'nobody': {
            'select': 'tag',
            'tags': ['nobody'],
          },
        },
      }),
    );
    write('varar/a.md', 'I withdraw 5.\n\n---\n\nI withdraw 7.\n');
    write('varar/b.md', 'I withdraw 9.\n');
  });
  tearDown(() => root.deleteSync(recursive: true));

  test('a group that selects nothing still records every example, skipped', () async {
    final result = await Process.run(
      Platform.resolvedExecutable,
      ['test', '--reporter', 'expanded', 'test/fixtures/group_run.dart'],
      environment: {'VARAR_FIXTURE_ROOT': root.path, 'VARAR_GROUP': 'nobody'},
    );
    expect(result.exitCode, 0, reason: '${result.stdout}${result.stderr}');
    expect('${result.stdout}', contains('All tests skipped.'));

    Map<String, Object?> record(String oath) =>
        jsonDecode(File('${root.path}/.varar/nobody/varar/$oath.json').readAsStringSync())
            as Map<String, Object?>;
    final a = record('a.md');
    final b = record('b.md');
    expect(a['group'], 'nobody');
    expect(b['group'], 'nobody');
    expect([for (final e in a['examples'] as List) (e as Map)['status']], ['skipped', 'skipped']);
    expect([for (final e in b['examples'] as List) (e as Map)['status']], ['skipped']);
  });
}
