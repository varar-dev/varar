// ADR 0021: the core calls releaseContext once per created state, after the
// last step, whatever happened, step files last created first.
import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

typedef Call = ({String file, Object? state, Object? failure});

StepDefinition step(String expression, String file, StepHandler handler) => StepDefinition(
  expression: expression,
  expressionSourceFile: file,
  expressionSourceLine: 1,
  handler: handler,
  kind: StepKind.stimulus,
);

Registry registryOf(List<StepDefinition> steps) =>
    buildRegistry(parameterTypes: const [], steps: steps);

Future<Object?> runOne(
  String source,
  Registry registry, {
  CreateContext? createContext,
  ReleaseContext? releaseContext,
}) async {
  final p = plan(parse('x.md', source), registry, emptyWorkspace());
  final example =
      collectExamples(p, createContext: createContext, releaseContext: releaseContext).single;
  try {
    await example.run();
    return null;
  } catch (e) {
    return e;
  }
}

final class Recorder {
  Recorder([this.errors = const {}]);
  final Map<String, Object> errors;
  final calls = <Call>[];

  List<ReleaseFailure> release(String file, Object? state, Object? failure, ExampleScope _) {
    calls.add((file: file, state: state, failure: failure));
    final error = errors[file];
    return error == null ? const [] : [ReleaseFailure(error, StackTrace.current)];
  }
}

Never boom(String message) => throw Exception(message);

void main() {
  test(
    'a passing example releases each created state, last created first, with no failure',
    () async {
      final r = registryOf([
        step('a', 'a.dart', (_, _) => null),
        step('b', 'b.dart', (_, _) => null),
      ]);
      final rec = Recorder();
      final err = await runOne(
        '# X\n\na. b.\n',
        r,
        createContext: (file, _) => 'state of $file',
        releaseContext: rec.release,
      );
      expect(err, isNull);
      expect(rec.calls, [
        (file: 'b.dart', state: 'state of b.dart', failure: null),
        (file: 'a.dart', state: 'state of a.dart', failure: null),
      ]);
    },
  );

  test('a step file whose steps did not run is never created, so never released', () async {
    final r = registryOf([
      step('a', 'a.dart', (_, _) => boom('boom')),
      step('b', 'b.dart', (_, _) => null),
    ]);
    final rec = Recorder();
    await runOne('# X\n\na. b.\n', r, releaseContext: rec.release);
    expect([for (final c in rec.calls) c.file], ['a.dart']);
  });

  test('release sees the failure, and receives the state the last stimulus returned', () async {
    final r = registryOf([
      step('replace', 'a.dart', (_, _) => 2),
      step('fail', 'a.dart', (_, _) => boom('boom')),
    ]);
    final rec = Recorder();
    final err = await runOne(
      '# X\n\nreplace. fail.\n',
      r,
      createContext: (_, _) => 1,
      releaseContext: rec.release,
    );
    expect(errorMessage(err), 'boom');
    expect(rec.calls, [(file: 'a.dart', state: 2, failure: err)]);
  });

  test('a factory that throws fails its step, and its step file is still released', () async {
    final r = registryOf([step('a', 'a.dart', (_, _) => null)]);
    final rec = Recorder();
    final steps = <StepObservation>[];
    final p = plan(parse('x.md', '# X\n\na.\n'), r, emptyWorkspace());
    final example =
        collectExamples(
          p,
          createContext: (_, _) => boom('factory failed'),
          releaseContext: rec.release,
          observer: steps.add,
        ).single;
    final err = await example.run().then<Object?>((_) => null, onError: (Object e) => e);
    expect(errorMessage(err), 'factory failed');
    expect(steps.single.passed, isFalse);
    expect(rec.calls, [(file: 'a.dart', state: null, failure: err)]);
  });

  test('an example whose expected failure happened passed, so release sees no failure', () async {
    final r = registryOf([step('fail', 'a.dart', (_, _) => boom('boom'))]);
    final rec = Recorder();
    final err = await runOne(
      '# X\n\nfail.\n\n```error\nboom\n```\n',
      r,
      releaseContext: rec.release,
    );
    expect(err, isNull);
    expect(rec.calls, [(file: 'a.dart', state: null, failure: null)]);
  });

  test('release is awaited', () async {
    final r = registryOf([step('a', 'a.dart', (_, _) => null)]);
    var released = false;
    await runOne(
      '# X\n\na.\n',
      r,
      releaseContext: (_, _, _, _) async {
        await Future<void>.delayed(Duration.zero);
        released = true;
        return const [];
      },
    );
    expect(released, isTrue);
  });

  test('a release error fails a passing example with a ReleaseError holding every error', () async {
    final r = registryOf([
      step('a', 'a.dart', (_, _) => null),
      step('b', 'b.dart', (_, _) => null),
    ]);
    final a = Exception('a jammed');
    final b = Exception('b jammed');
    final rec = Recorder({'a.dart': a, 'b.dart': b});
    final err = await runOne('# X\n\na. b.\n', r, releaseContext: rec.release);
    expect(err, isA<ReleaseError>());
    expect([for (final f in readReleaseFailures(err)) f.error], [b, a]);
    expect(errorMessage(err), contains('b jammed'));
    expect(errorMessage(err), contains('a jammed'));
  });

  test("a release error rides beside a failed example's own failure, never replacing it", () async {
    final r = registryOf([step('fail', 'a.dart', (_, _) => boom('boom'))]);
    final jam = Exception('jammed');
    final err = await runOne('# X\n\nfail.\n', r, releaseContext: (_, _, _, _) => throw jam);
    expect(err, isA<StepFailure>());
    expect(errorMessage(err), 'boom');
    expect([for (final f in readReleaseFailures(err)) f.error], [jam]);
  });

  test('the run result reports release failures beside the failure, on the first line', () {
    final released = ReleaseError([ReleaseFailure(Exception('jammed'), StackTrace.empty)]);
    final passedButReleaseFailed = toExampleFailures(released, 'x.md', 3);
    expect(passedButReleaseFailed.failure, isNull);
    expect(
      [for (final f in passedButReleaseFailed.releaseFailures) (f.line, f.message)],
      [(3, 'jammed')],
    );
    final result = ExampleResult(
      name: 'x',
      passed: false,
      lines: const [3],
      releaseFailures: passedButReleaseFailed.releaseFailures,
    );
    expect(result.toJson()['status'], 'failed');
    expect(result.toJson().containsKey('failure'), isFalse);
  });
}
