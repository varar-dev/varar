// ADR 0021: `use` remembers a resource and how to release it; release runs the
// releases last first, sees the failure, and returns every error rather than
// stopping at the first.
import 'package:test/test.dart';
import 'package:varar/registry.dart';
import 'package:varar/varar.dart';
import 'package:varar_core/varar_core.dart';

typedef Ctx = ({String name});

void main() {
  test('use returns the resource, and release runs sync and async releases last first', () async {
    final log = <String>[];
    final run = ExampleRun();
    expect(run.context.use('a', log.add), 'a');
    expect(
      run.context.use('b', (String b) async {
        await Future<void>.delayed(Duration.zero);
        log.add(b);
      }),
      'b',
    );
    expect(await run.release(null), isEmpty);
    expect(log, ['b', 'a']);
  });

  test('failure is null until release, then set before any release runs', () async {
    final run = ExampleRun();
    final failure = Exception('boom');
    Object? seen = 'not released';
    run.context.use(1, (_) => seen = run.context.failure);
    expect(run.context.failure, isNull);
    await run.release(failure);
    expect(seen, same(failure));
  });

  test('one failing release does not stop the others, and every error is returned', () async {
    final log = <String>[];
    final run = ExampleRun();
    final first = Exception('first');
    final second = Exception('second');
    run.context.use('a', (String a) {
      log.add(a);
      throw second;
    });
    run.context.use('b', (String b) async {
      log.add(b);
      throw first;
    });
    expect([for (final f in await run.release(null)) f.error], [first, second]);
    expect(log, ['b', 'a']);
  });

  test('use after release is refused', () async {
    final run = ExampleRun();
    await run.release(null);
    expect(() => run.context.use(1, (_) {}), throwsStateError);
  });

  test('the run context carries the picked group, and none when no group was picked', () {
    expect(ExampleRun(group: 'browser').context.group, 'browser');
    expect(ExampleRun().context.group, isNull);
  });

  group('through steps()', () {
    Future<Object?> runOne(String markdown, Steps<Object?> s, {String? group}) async {
      final loaded = loadSteps([s], group: group);
      final example =
          collectExamples(
            plan(parse('t.md', markdown), loaded.registry, emptyWorkspace()),
            createContext: loaded.createContext,
            releaseContext: loaded.releaseContext,
          ).single;
      try {
        await example.run();
        return null;
      } catch (e) {
        return e;
      }
    }

    test(
      'a factory taking the run context has what it used released, seeing the failure',
      () async {
        final log = <String>[];
        final s =
            steps<Ctx>((RunContext run) {
                final name = run.use('door', (String d) => log.add('release $d: ${run.failure}'));
                return (name: name);
              })
              ..stimulus('I open the {word} now', (Ctx state, String word) {
                log.add('${state.name} $word');
              })
              ..stimulus('it breaks', () => throw StateError('broken'));
        final err = await runOne('# X\n\nI open the door now. it breaks.\n', s);
        expect(err, isA<StepFailure>());
        // The author sees what the step threw, not where the core caught it.
        expect(log, ['door door', 'release door: Bad state: broken']);
      },
    );

    test('a release error fails an example whose steps passed', () async {
      final s = steps<Ctx>(
        (RunContext run) => (name: run.use('door', (_) => throw Exception('jammed'))),
      )..stimulus('I wait', () {});
      final err = await runOne('# X\n\nI wait.\n', s);
      expect(err, isA<ReleaseError>());
      expect(errorMessage(err), "releasing the example's state failed: jammed");
    });

    test('a zero-argument factory still works, and releases nothing', () async {
      final s = steps<Ctx>(() => (name: 'plain'))
        ..sensor('the name is {word} indeed', (Ctx c) => c.name);
      final err = await runOne('# X\n\nthe name is plain indeed.\n', s);
      expect(err, isNull);
    });

    test('a factory taking the run context receives the picked group', () async {
      final s = steps<Ctx>((RunContext run) => (name: '${run.group}'))
        ..sensor('the group is {word} indeed', (Ctx c) => c.name);
      expect(await runOne('# X\n\nthe group is browser indeed.\n', s, group: 'browser'), isNull);
      expect(await runOne('# X\n\nthe group is null indeed.\n', s), isNull);
    });

    test('a factory of any other shape is refused', () {
      expect(() => steps<Ctx>((int a, int b) => (name: 'x')), throwsArgumentError);
    });
  });
}
