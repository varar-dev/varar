import 'package:test/test.dart';
import 'package:varar/registry.dart';
import 'package:varar/varar.dart';
import 'package:varar_core/varar_core.dart';

import 'other.steps.dart';

typedef Ctx = ({int count});

// Run every example of `markdown` against `all`, returning the failures.
Future<List<Object>> run(String markdown, List<Steps<Object?>> all) async {
  final loaded = loadSteps(all);
  final doc = parse('t.md', markdown);
  final failures = <Object>[];
  for (final example in collectExamples(
    plan(doc, loaded.registry, emptyWorkspace()),
    createContext: loaded.createContext,
  )) {
    try {
      await example.run();
    } catch (e) {
      failures.add(e);
    }
  }
  return failures;
}

void main() {
  test('a step records the file and line it was defined at', () {
    final s = steps()..stimulus('I wait', () {});
    final step = loadSteps([s]).registry.steps.single;
    expect(step.expressionSourceFile, endsWith('steps_test.dart'));
    expect(step.expressionSourceLine, greaterThan(0));
  });

  test('state is created per example and replaced by what a stimulus returns', () async {
    final s =
        steps<Ctx>(() => (count: 0))
          ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
          ..sensor('the count is {int}', (Ctx state) => state.count);
    expect(
      await run('I increment. I increment. the count is 2.\n\n---\n\nthe count is 0.', [s]),
      isEmpty,
    );
  });

  test('a handler declares only the parameters it needs', () async {
    final seen = <Object?>[];
    final s =
        steps()
          ..stimulus('none {int} {word}', () => seen.add('none'))
          ..stimulus('state {int} {word}', (Object? state) => seen.add('state'))
          ..stimulus('one {int} {word}', (Object? state, int n) => seen.add(n))
          ..stimulus('all {int} {word}', (Object? state, int n, String w) => seen.add('$n$w'));
    // `seen.add` returns nothing a stateless stimulus could mistake for state.
    expect(await run('none 1 a. state 2 b. one 3 c. all 4 d', [s]), isEmpty);
    expect(seen, ['none', 'state', 3, '4d']);
  });

  test('a handler declaring more parameters than the step provides fails that step', () async {
    final s = steps()..stimulus('I wait', (Object? state, int surplus) {});
    final failure = (await run('I wait.', [s])).single as StepFailure;
    expect(failure.message, contains('declares more parameters'));
  });

  test('an async handler is awaited', () async {
    final s =
        steps<Ctx>(() async => (count: 40))
          ..stimulus('I add {int}', (Ctx state, int n) async => (count: state.count + n))
          ..sensor('the count is {int}', (Ctx state) async => state.count);
    expect(await run('I add 2. the count is 42.', [s]), isEmpty);
  });

  test('a stimulus that returns something that is not the state is a shape error', () async {
    final s = steps<Ctx>(() => (count: 0))..stimulus('I increment', (Ctx state) => state.count + 1);
    final failure = (await run('I increment.', [s])).single as StepFailure;
    expect(failure.error, isA<ReturnShapeError>());
  });

  test('param parses with the capture groups and formats the actual side', () async {
    final s =
        steps()
          ..param(
            'point',
            RegExp(r'\((\d+), (\d+)\)'),
            (String x, String y) => (int.parse(x), int.parse(y)),
            ((int, int) p) => '(${p.$1}, ${p.$2})',
          )
          ..sensor('the origin is {point}', () => (0, 1));
    final failure = (await run('the origin is (0, 0).', [s])).single as StepFailure;
    expect(failure.message, 'cell 1: expected (0, 0) but was (0, 1)');
  });

  test('a parameter type defined in one file is usable from another', () async {
    final s = steps()..sensor('I shout {loud}', (Object? state, String word) => word);
    expect(await run('I shout HELLO.', [s, other]), isEmpty);
  });

  // One registry for the whole project (conformance bundle
  // 29-shared-parameter-type): a name is declared once, whichever file does it.
  // Both declaration sites are named, as file:line. This file's lines move
  // with every edit, so only other.steps.dart's is pinned to a number.
  Matcher refusedWith(Pattern message) =>
      throwsA(isA<RegistryError>().having((e) => e.message, 'message', matches(message)));

  test('a parameter type declared in two files is refused, naming both declarations', () {
    final s = steps()..param('loud', RegExp(r'[A-Z]+'));
    expect(
      () => loadSteps([s, other]),
      refusedWith(
        RegExp(
          r'^duplicate parameter type \{loud\} at \S*steps_test\.dart:\d+ and \S*other\.steps\.dart:4: a parameter type is declared once for the whole project$',
        ),
      ),
    );
  });

  test('a parameter type declared twice in one file is refused, naming both declarations', () {
    final s =
        steps()
          ..param('loud', RegExp(r'[A-Z]+'))
          ..param('loud', RegExp(r'[a-z]+'));
    late final String message;
    try {
      loadSteps([s]);
      fail('expected a RegistryError');
    } on RegistryError catch (e) {
      message = e.message;
    }
    final sites = RegExp(
      r'^duplicate parameter type \{loud\} at \S*steps_test\.dart:(\d+) and \S*steps_test\.dart:(\d+): a parameter type is declared once for the whole project$',
    ).firstMatch(message);
    expect(sites, isNotNull, reason: message);
    // Two declarations on consecutive lines of the cascade above.
    expect(int.parse(sites!.group(2)!), int.parse(sites.group(1)!) + 1);
  });

  for (final builtin in ['int', 'float', 'word', 'string', 'emph', 'double', 'bigdecimal']) {
    test('a parameter type declared under the built-in name $builtin is refused', () {
      final s = steps()..param(builtin, RegExp(r'[A-Z]+'));
      expect(
        () => loadSteps([s]),
        refusedWith(
          RegExp(
            '^parameter type \\{$builtin\\} at \\S*steps_test\\.dart:\\d+ '
            'redeclares a built-in parameter type\$',
          ),
        ),
      );
    });
  }

  test('steps() twice in one file is refused', () {
    final a = steps()..stimulus('a', () {});
    final b = steps()..stimulus('b', () {});
    expect(
      () => loadSteps([a, b]),
      throwsA(
        isA<RegistryError>().having(
          (e) => e.message,
          'message',
          contains('steps() called more than once'),
        ),
      ),
    );
  });

  test('a duplicate expression names both definitions', () {
    final s =
        steps()
          ..stimulus('I wait', () {})
          ..stimulus('I wait', () {});
    expect(
      () => loadSteps([s]),
      throwsA(
        isA<RegistryError>().having(
          (e) => e.message,
          'message',
          contains('duplicate step definition for "I wait"'),
        ),
      ),
    );
  });

  test('an undefined parameter type is reported with the step that uses it and where', () {
    final s = steps()..stimulus('I fly to {airport}', () {});
    expect(
      () => loadSteps([s]),
      refusedWith(
        RegExp(
          r'^Undefined parameter type \{airport\} in step "I fly to \{airport\}" '
          r'at \S*steps_test\.dart:\d+: no step file declares it$',
        ),
      ),
    );
  });

  group('callerLocationFromStack', () {
    test('skips its own library and reads the first frame outside it', () {
      const stack = '''
#0      _callerLocation (package:varar/src/internal.dart:190:60)
#1      Steps.stimulus (package:varar/src/internal.dart:35:71)
#2      fixture (file:///work/test/varar/counter.steps.dart:7:5)
#3      main (file:///work/test/varar_test.dart:5:22)
''';
      expect(callerLocationFromStack(stack), ('/work/test/varar/counter.steps.dart', 7));
    });

    test('keeps a package: URI as it is', () {
      const stack = '''
#0      _callerLocation (package:varar/src/internal.dart:190:60)
#1      steps (package:varar/src/internal.dart:60:30)
#2      yahtzee (package:shop/steps/yahtzee.steps.dart:4:17)
''';
      expect(callerLocationFromStack(stack), ('package:shop/steps/yahtzee.steps.dart', 4));
    });

    test('ignores frames it cannot read', () {
      const stack = '''
#0      _callerLocation (package:varar/src/internal.dart:190:60)
<asynchronous suspension>
#1      a (file:///work/a.steps.dart:3:1)
''';
      expect(callerLocationFromStack(stack), ('/work/a.steps.dart', 3));
    });

    test('is <unknown> when no frame is outside the library', () {
      expect(callerLocationFromStack(''), ('<unknown>', 0));
    });
  });
}
