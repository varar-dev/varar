import 'dart:io';

import 'package:test/test.dart';
import 'package:varar_config/varar_config.dart';
import 'package:varar_core/varar_core.dart';
import 'package:varar_runner/varar_runner.dart';

void main() {
  late Directory root;
  setUp(() => root = Directory.systemTemp.createTempSync('varar-runner'));
  tearDown(() => root.deleteSync(recursive: true));

  File write(String rel, String contents) =>
      File('${root.path}/$rel')
        ..createSync(recursive: true)
        ..writeAsStringSync(contents);

  group('globToRegex', () {
    bool matches(String glob, String path) => globToRegex(glob).hasMatch(path);

    test('** spans directories, * and ? do not', () {
      expect(matches('varar/**/*.md', 'varar/a.md'), isTrue);
      expect(matches('varar/**/*.md', 'varar/shared/deep/a.md'), isTrue);
      expect(matches('varar/**/*.md', 'docs/a.md'), isFalse);
      expect(matches('varar/*.md', 'varar/shared/a.md'), isFalse);
      expect(matches('**/*.md', 'a.md'), isTrue);
      expect(matches('varar/**', 'varar'), isTrue);
      expect(matches('varar/**', 'varar/a/b.md'), isTrue);
      expect(matches('a?.md', 'ab.md'), isTrue);
      expect(matches('a?.md', 'a/.md'), isFalse);
    });

    test('everything else is literal', () {
      expect(matches('a+b(1).md', 'a+b(1).md'), isTrue);
      expect(matches('a.md', 'aXmd'), isFalse);
    });
  });

  group('findOaths', () {
    const config = Config(docsInclude: ['varar/**/*.md'], docsExclude: ['varar/wip/**']);

    test('returns included files minus excluded ones, sorted by oath path', () {
      write('varar/b.md', '');
      write('varar/a.md', '');
      write('varar/shared/c.md', '');
      write('varar/wip/d.md', '');
      write('varar/notes.txt', '');
      write('README.md', '');
      expect(
        [for (final f in findOaths(config, root.path)) toOathPath(root.path, f)],
        ['varar/a.md', 'varar/b.md', 'varar/shared/c.md'],
      );
    });

    test('discovers a symlinked oath', () {
      final target = write('elsewhere/original.md', '# linked');
      Directory('${root.path}/varar').createSync();
      Link('${root.path}/varar/linked.md').createSync(target.path);
      expect(
        [for (final f in findOaths(config, root.path)) toOathPath(root.path, f)],
        ['varar/linked.md'],
      );
    });

    test('an empty include discovers nothing', () {
      write('varar/a.md', '');
      expect(findOaths(const Config(), root.path), isEmpty);
    });
  });

  test('toOathPath keeps a path above the root addressable', () {
    expect(toOathPath('${root.path}/project', '${root.path}/shared/b.md'), '../shared/b.md');
  });

  group('FileBaselineStore', () {
    test('has no baseline until one is written', () {
      expect(FileBaselineStore(root.path).read(), isNull);
    });

    test('reads a legacy varar.lock.json only while varar.lock is absent, then retires it', () {
      final legacy = write(legacyLockFileName, '{"version":2,"oaths":{}}');
      final store = FileBaselineStore(root.path);
      expect(store.read(), '{"version":2,"oaths":{}}');
      store.write('$lockHeader\n');
      expect(store.read(), '$lockHeader\n');
      expect(legacy.existsSync(), isFalse);
    });
  });

  test('exampleNames are the planned names, which are already unique per oath', () {
    var registry = createRegistry();
    registry = addStep(
      registry,
      expression: 'a decimal and a roman number',
      expressionSourceFile: 's.dart',
      expressionSourceLine: 1,
      handler: (state, args) => null,
      kind: StepKind.sensor,
    );
    const table = '| decimal | roman |\n| - | - |\n| 1 | I |\n';
    final executionPlan = planOath(
      'r.md',
      'Each row is a decimal and a roman number:\n\n$table\n---\n\nAgain a decimal and a roman number:\n\n$table',
      registry,
      emptyWorkspace(),
    );
    expect(exampleNames(executionPlan), ['1 / I', '1 / I (2)']);
  });

  test('renderFailure anchors a mismatch to the Markdown', () async {
    var registry = createRegistry();
    registry = addStep(
      registry,
      expression: 'the answer is {int}',
      expressionSourceFile: 's.dart',
      expressionSourceLine: 1,
      handler: (state, args) => 43,
      kind: StepKind.sensor,
    );
    final executionPlan = planOath(
      'a.md',
      '# Q\n\nSo the answer is 42.',
      registry,
      emptyWorkspace(),
    );
    Object? caught;
    try {
      await collectExamples(executionPlan).single.run();
    } catch (e) {
      caught = e;
    }
    expect(
      renderFailure(caught!),
      'Cell mismatch at a.md:3:18 — the answer is 42\n'
      '  a.md:3:18 | cell 1 — expected: 42, actual: 43',
    );
  });
}
