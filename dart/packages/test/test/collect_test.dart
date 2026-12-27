// The drift gate and discovery of the package:test adapter, exercised through
// collectVarar — everything runVarar does short of declaring tests.
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar/varar.dart';
import 'package:varar_core/varar_core.dart';
import 'package:varar_runner/varar_runner.dart';
import 'package:varar_test/varar_test.dart';

final withdraw = steps()..stimulus('I withdraw {int}', () {});
final deposit = steps()..stimulus('I deposit {int}', () {});
final teller =
    steps()
      ..stimulus('I withdraw {int}', () {})
      ..stimulus('I deposit {int}', () {});
final ambiguous =
    steps()
      ..stimulus('I have {int} cukes', () {})
      ..stimulus('I have 5 cukes', () {});

void main() {
  late Directory root;
  late StringBuffer notices;

  void write(String rel, String contents) =>
      File('${root.path}/$rel')
        ..createSync(recursive: true)
        ..writeAsStringSync(contents);

  setUp(() {
    root = Directory.systemTemp.createTempSync('varar-test');
    notices = StringBuffer();
    write('varar.config.json', '{"docs": {"include": ["varar/**/*.md"], "exclude": []}}');
  });
  tearDown(() => root.deleteSync(recursive: true));

  List<VararCase> collect(Steps<Object?> s, {bool update = false, String? group}) =>
      collectVarar([s], root: root.path, update: update, notices: notices, group: group);

  String? lock() {
    final file = File('${root.path}/varar.lock');
    return file.existsSync() ? file.readAsStringSync() : null;
  }

  test('one case per example, named within its oath', () {
    write('varar/bank.md', '# Bank\n\nI withdraw 40.\n\n---\n\nI withdraw 10.\n');
    final cases = collect(withdraw);
    expect(
      [for (final c in cases) (c.oathPath, c.name)],
      [('varar/bank.md', 'Bank › I withdraw 40'), ('varar/bank.md', 'Bank › I withdraw 10')],
    );
    expect(
      [for (final c in cases) c.lines],
      [
        [3],
        [7],
      ],
    );
  });

  test('a clean run records the baseline', () {
    write('varar/bank.md', 'I withdraw 40.\n');
    collect(withdraw);
    expect(lock(), '$lockHeader\nvarar/bank.md\tI withdraw 40\n');
  });

  test('a paragraph that stops matching fails, and keeps its baseline', () {
    // A second example keeps matching: an oath left with none is a different
    // error (oath-without-examples), not drift.
    write('varar/bank.md', 'I withdraw 40.\n\n---\n\nI deposit 10.\n');
    collect(teller);
    final before = lock();
    final cases = collect(deposit);
    expect([for (final c in cases) c.name], ['I deposit 10', 'varar:drift:1']);
    final finding = cases.last;
    expect(finding.run, isNull);
    expect(finding.message, contains('varar/bank.md:1'));
    expect(finding.message, contains('(drift): "I withdraw 40"'));
    expect(lock(), before);
  });

  test('update accepts drift and re-records the baseline', () {
    // As above: the oath keeps one live example, so only the drift is at stake.
    write('varar/bank.md', 'I withdraw 40.\n\n---\n\nI deposit 10.\n');
    collect(teller);
    expect([for (final c in collect(deposit, update: true)) c.name], ['I deposit 10']);
    expect(lock(), '$lockHeader\nvarar/bank.md\tI deposit 10\n');
  });

  test('a stale lock entry is reported without update and pruned with it', () {
    write('varar/bank.md', 'I withdraw 40.\n');
    write('varar.lock', '$lockHeader\nbank.md\tI withdraw 40\nvarar/bank.md\tI withdraw 40\n');
    collect(withdraw);
    expect(lock(), contains('\nbank.md\t'));
    collect(withdraw, update: true);
    expect(lock(), '$lockHeader\nvarar/bank.md\tI withdraw 40\n');
  });

  test('a paragraph that becomes an example is a notice, not a failure', () {
    write('varar/bank.md', 'I withdraw 40.\n\nThen the branch closed for good.\n');
    collect(withdraw);
    final both =
        steps()
          ..stimulus('I withdraw {int}', () {})
          ..stimulus('the branch closed', () {});
    final cases = collect(both);
    expect(cases.every((c) => c.run != null), isTrue);
    expect(
      notices.toString(),
      'varar: varar/bank.md:3 became an example: "Then the branch closed for good" — '
      'if that sentence is explanation, reword it so it matches no step\n',
    );
  });

  test('an ambiguous step is a failing case, not a silently missing example', () {
    write('varar/cukes.md', 'I have 5 cukes.\n');
    final finding = collect(ambiguous).single;
    expect(finding.name, 'varar:diagnostic:ambiguous-match');
    expect(finding.message, startsWith('varar/cukes.md:1:1: Ambiguous step: "I have 5 cukes"'));
  });

  test('an oath in which no sentence matches a step is a failing case', () {
    write('varar/notes.md', '# Notes\n\nNothing here matches a step.\n');
    final finding = collect(withdraw).single;
    expect(finding.name, 'varar:diagnostic:oath-without-examples');
    expect(finding.run, isNull);
    expect(finding.message, startsWith('varar/notes.md:1:1: This oath has no example'));
  });

  test('an example without a sensor fails the run when the config makes it an error', () {
    write(
      'varar.config.json',
      '{"docs": {"include": ["varar/**/*.md"], "exclude": []}, '
          '"diagnostics": {"example-without-sensor": "error"}}',
    );
    write('varar/bank.md', '# Bank\n\nI withdraw 40.\n');
    final cases = collect(withdraw);
    expect([for (final c in cases) c.name], ['Bank', 'varar:diagnostic:example-without-sensor']);
    final finding = cases.last;
    expect(finding.run, isNull);
    expect(
      finding.message,
      startsWith('varar/bank.md:3:1: This example has no sensor, so it checks nothing'),
    );
  });

  test('an example without a sensor is only a warning by default: the run passes', () {
    write('varar/bank.md', '# Bank\n\nI withdraw 40.\n');
    final cases = collect(withdraw);
    expect([for (final c in cases) c.name], ['Bank']);
    expect(cases.single.run, isNotNull);
  });

  test('a section another oath references runs there, not on its own', () {
    write('varar/shared.md', '## Setup\n\nI withdraw 1.\n');
    write('varar/bank.md', '[Setup](./shared.md#setup)\n\nI withdraw 40.\n');
    final cases = collect(withdraw);
    expect([for (final c in cases) c.oathPath], ['varar/bank.md']);
    expect(cases.single.referenced.keys, ['varar/shared.md']);
    // Only this oath's own lines: the spliced step's line is in shared.md.
    expect(cases.single.lines, [3]);
  });

  test('a failing example throws the failure the run record is built from', () async {
    write('varar/q.md', 'The answer is 42.\n');
    final wrong = steps()..sensor('The answer is {int}', () => 43);
    final run = collect(wrong).single.run!;
    await expectLater(
      run,
      throwsA(
        isA<StepFailure>().having((f) => f.message, 'message', 'cell 1: expected 42 but was 43'),
      ),
    );
  });

  test('an example whose release fails, fails, and reports the release errors', () async {
    write('varar/door.md', 'I open the door.\n\n---\n\nI open the door. It breaks.\n');
    final door =
        steps<String>(
            (RunContext run) => run.use('door', (_) => throw Exception('the door jammed')),
          )
          ..stimulus('I open the door', () {})
          ..stimulus('It breaks', () => throw Exception('it broke'));
    final [passing, failing] = [for (final c in collect(door)) c.run!];

    // Its steps passed: the release error is what it reports.
    final released = await passing().then<Object?>((_) => null, onError: (Object e) => e);
    expect(released, isA<ReleaseError>());
    final onlyRelease = toExampleFailures(released!, 'varar/door.md', 1);
    expect(onlyRelease.failure, isNull);
    expect(
      [for (final f in onlyRelease.releaseFailures) (f.line, f.message)],
      [(1, 'the door jammed')],
    );

    // Its step failed: that failure stays first, the release error beside it.
    final failed = await failing().then<Object?>((_) => null, onError: (Object e) => e);
    final both = toExampleFailures(failed!, 'varar/door.md', 5);
    expect(both.failure?.message, 'it broke');
    expect([for (final f in both.releaseFailures) f.message], ['the door jammed']);
    expect(renderFailure(failed), contains("it broke\n  at varar/door.md:5:18"));
    expect(
      renderFailure(failed),
      endsWith("Releasing the example's state also failed:\n  - the door jammed"),
    );
  });

  group('VARAR_GROUP (ADR 0020)', () {
    const tagGroupConfig =
        '{"docs": {"include": ["varar/**/*.md"], "exclude": []}, '
        '"groups": {"smoke": {"select": "tag", "tags": ["smoke"]}, '
        '"picked": {"select": "file", "path": "picked.txt"}}}';
    const bank = '# Bank\n\n<!-- @smoke -->\nI withdraw 40.\n\n---\n\nI withdraw 10.\n';

    test('examples outside the group are collected unselected; the lock still covers them', () {
      write('varar.config.json', tagGroupConfig);
      write('varar/bank.md', bank);
      collect(withdraw);
      final full = lock();
      final cases = collect(withdraw, group: 'smoke');
      expect(
        [for (final c in cases) (c.exampleName, c.selected)],
        [('Bank › I withdraw 40', true), ('Bank › I withdraw 10', false)],
      );
      expect(lock(), full);
      expect(collect(withdraw).every((c) => c.selected), isTrue);
    });

    test('the factory receives the group', () async {
      write('varar.config.json', tagGroupConfig);
      write('varar/bank.md', bank);
      String? seen = 'never ran';
      final s = steps<Object?>((RunContext run) => seen = run.group)
        ..stimulus('I withdraw {int}', () {});
      await collect(s, group: 'smoke').first.run!();
      expect(seen, 'smoke');
      await collect(s).first.run!();
      expect(seen, isNull);
    });

    test('an unknown group fails before anything is written', () {
      write('varar.config.json', tagGroupConfig);
      write('varar/bank.md', bank);
      expect(
        () => collect(withdraw, group: 'nope'),
        throwsA(
          isA<SelectionError>().having(
            (e) => e.message,
            'message',
            'VARAR_GROUP=nope names no group in varar.config.json (declared: picked, smoke)',
          ),
        ),
      );
      expect(lock(), isNull);
    });

    test('a selection file line that selects nothing fails the run', () {
      write('varar.config.json', tagGroupConfig);
      write('varar/bank.md', bank);
      write('picked.txt', 'varar/bank.md\tI withdraw 10\nvarar/gone.md\n');
      expect(
        () => collect(withdraw, group: 'picked'),
        throwsA(
          isA<SelectionError>().having(
            (e) => e.message,
            'message',
            'picked.txt:2: no example is in varar/gone.md',
          ),
        ),
      );
      write('picked.txt', 'varar/bank.md\tI withdraw 10\n');
      expect([for (final c in collect(withdraw, group: 'picked')) c.selected], [false, true]);
    });
  });
}
