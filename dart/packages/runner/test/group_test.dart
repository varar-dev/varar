// ADR 0020's shell half: reading VARAR_GROUP and resolving a group's selector
// against the project.
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar_config/varar_config.dart';
import 'package:varar_core/varar_core.dart';
import 'package:varar_runner/varar_runner.dart';

void main() {
  late Directory root;
  setUp(() => root = Directory.systemTemp.createTempSync('varar-group'));
  tearDown(() => root.deleteSync(recursive: true));

  void write(String rel, String contents) =>
      File('${root.path}/$rel')
        ..createSync(recursive: true)
        ..writeAsStringSync(contents);

  test('VARAR_GROUP unset or empty picks no group', () {
    expect(groupFromEnv({}), isNull);
    expect(groupFromEnv({'VARAR_GROUP': ''}), isNull);
    expect(groupFromEnv({'VARAR_GROUP': 'smoke'}), 'smoke');
  });

  test('an unknown group names itself as VARAR_GROUP=<name> and the declared groups', () {
    expect(
      unknownGroupMessage('nope', ['b', 'a']),
      'VARAR_GROUP=nope names no group in varar.config.json (declared: a, b)',
    );
    expect(
      () => resolveGroup(root.path, const Config(), 'nope', const []),
      throwsA(
        isA<SelectionError>().having(
          (e) => e.message,
          'message',
          'VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)',
        ),
      ),
    );
  });

  test('a glob group selects only the discovered oaths its globs match', () {
    write('varar/a.md', '');
    write('varar/b.md', '');
    write('other/c.md', '');
    const config = Config(
      groups: {
        'g': GlobGroupSelector(include: ['**/*.md'], exclude: ['varar/b.md']),
      },
    );
    expect(
      resolveGroup(root.path, config, 'g', ['varar/a.md', 'varar/b.md']),
      isA<GlobSelector>().having((s) => s.oathPaths, 'oathPaths', ['varar/a.md']),
    );
  });

  test('a file group reads its selection file, and a missing one is an error', () {
    const config = Config(groups: {'g': FileGroupSelector('sel.txt')});
    expect(
      () => resolveGroup(root.path, config, 'g', const []),
      throwsA(
        isA<SelectionError>().having(
          (e) => e.message,
          'message',
          'sel.txt: the selection file of group "g" does not exist',
        ),
      ),
    );
    write('sel.txt', 'varar/a.md\n');
    expect(
      resolveGroup(root.path, config, 'g', const []),
      isA<FileSelector>()
          .having((s) => s.path, 'path', 'sel.txt')
          .having((s) => s.text, 'text', 'varar/a.md\n'),
    );
  });

  test('a tag group is its tags', () {
    const config = Config(
      groups: {
        'g': TagGroupSelector(['smoke']),
      },
    );
    expect(
      resolveGroup(root.path, config, 'g', const []),
      isA<TagSelector>().having((s) => s.tags, 'tags', ['smoke']),
    );
  });
}
