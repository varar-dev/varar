import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

void main() {
  List<Diagnostic> diagnosticsOf(String source) =>
      plan(parse('p.md', source), createRegistry(), emptyWorkspace()).diagnostics;

  test('an oath that plans no example is reported once, at its first heading (#220)', () {
    final diagnostic =
        diagnosticsOf('Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.').single;
    expect(diagnostic.code, 'oath-without-examples');
    expect(diagnostic.severity, Severity.error);
    expect(
      (diagnostic.span.startLine, diagnostic.span.startCol, diagnostic.span.endLine),
      (3, 1, 3),
    );
  });

  test('an oath with no heading is reported at its first paragraph, an empty one at its start', () {
    List<(String, int, int)> at(String source) => [
      for (final d in diagnosticsOf(source)) (d.code, d.span.startLine, d.span.endOffset),
    ];
    expect(at('\nJust prose.'), [('oath-without-examples', 2, 12)]);
    expect(at(''), [('oath-without-examples', 1, 0)]);
  });

  // #220: an example in which every step is a stimulus checks nothing but
  // that its steps don't throw. (Every Dart step has a role, so the TypeScript
  // test for a step registered without one has no counterpart here.)
  Registry registryOf(List<(String, StepKind)> steps) {
    var r = createRegistry();
    for (final (expression, kind) in steps) {
      r = addStep(
        r,
        expression: expression,
        expressionSourceFile: 'bank.steps.dart',
        expressionSourceLine: 1,
        kind: kind,
        handler: (state, args) => null,
      );
    }
    return r;
  }

  const bankSteps = [
    ('{word} deposits {int}', StepKind.stimulus),
    ('{word} withdraws {int}', StepKind.stimulus),
    ("{word}'s balance is {int}", StepKind.sensor),
    ('debtor owes creditor', StepKind.sensor),
    ('debtor pays creditor', StepKind.stimulus),
  ];
  const code = 'example-without-sensor';

  List<Diagnostic> withoutSensor(String source, [DiagnosticLevels? levels]) {
    final registry = registryOf(bankSteps);
    final result =
        levels == null
            ? plan(parse('bank.md', source), registry, emptyWorkspace())
            : plan(parse('bank.md', source), registry, emptyWorkspace(), levels);
    return [
      for (final d in result.diagnostics)
        if (d.code == code) d,
    ];
  }

  test('an example in which every step is a stimulus is a warning over the whole example', () {
    final found = withoutSensor('# Bank\n\nAlice deposits 100.\nAlice withdraws 30.\n').single;
    expect(found.severity, Severity.warning);
    expect(
      found.message,
      "This example has no sensor, so it checks nothing but that its steps don't throw. "
      'Write a sensor for the outcome it describes.',
    );
    expect(
      (found.span.startLine, found.span.startCol, found.span.endLine, found.span.endCol),
      (3, 1, 4, 20),
    );
  });

  test('the level decides: off reports nothing, warn a warning, error an error', () {
    const source = 'Alice deposits 100.\n';
    List<Severity> at(DiagnosticLevel level) => [
      for (final d in withoutSensor(source, {code: level})) d.severity,
    ];
    expect(at(DiagnosticLevel.off), isEmpty);
    expect(at(DiagnosticLevel.warn), [Severity.warning]);
    expect(at(DiagnosticLevel.error), [Severity.error]);
    expect([for (final d in withoutSensor(source, {})) d.severity], [Severity.warning]);
  });

  test('an example with a sensor is not reported, wherever the sensor sits', () {
    expect(withoutSensor("Alice deposits 100.\nAlice's balance is 70.\n"), isEmpty);
    expect(withoutSensor("Alice's balance is 70.\nAlice deposits 100.\n"), isEmpty);
  });

  test('each example without a sensor is reported on its own, in document order', () {
    const source =
        'Alice deposits 100.\n\n---\n\n'
        "Bob deposits 5.\nBob's balance is 70.\n\n---\n\n"
        'Carol withdraws 1.\n';
    expect([for (final d in withoutSensor(source)) d.span.startLine], [1, 10]);
  });

  test('an expected-to-fail example needs no sensor: its failure is the outcome', () {
    expect(withoutSensor('Alice withdraws 30.\n\n```error\nInsufficient funds\n```\n'), isEmpty);
  });

  // The ambiguous sentence is not planned, and it may be the sensor.
  test('no example is reported while the oath has an error, at any level', () {
    final registry = registryOf([...bankSteps, ("Alice's balance is 70", StepKind.sensor)]);
    const source = "Alice deposits 100.\nAlice's balance is 70.\n\n---\n\nBob deposits 5.\n";
    final result = plan(parse('bank.md', source), registry, emptyWorkspace(), {
      code: DiagnosticLevel.error,
    });
    expect([for (final d in result.diagnostics) d.code], ['ambiguous-match']);
  });

  test('it is reported after every other diagnostic of the oath', () {
    const source = '- Alice deposits 100.\n\n<!-- @slow -->\n- Alice withdraws 30.\n';
    final result = plan(parse('bank.md', source), registryOf(bankSteps), emptyWorkspace());
    expect([for (final d in result.diagnostics) d.code], ['tag-merges-into-example', code]);
  });

  test('a header-bound table is reported once, at its binding paragraph', () {
    const table = '\n\n| debtor | creditor |\n| --- | --- |\n| Alice | Bob |\n| Bob | Carol |\n';
    expect(withoutSensor('debtor owes creditor$table'), isEmpty);
    expect(
      [
        for (final d in withoutSensor('debtor pays creditor$table'))
          (d.span.startLine, d.span.startCol, d.span.endLine, d.span.endCol),
      ],
      [(1, 1, 1, 21)],
    );
  });

  test('a sensor that a reference splices in counts for the example it joins', () {
    final registry = registryOf([
      ('{word} borrows {string}', StepKind.stimulus),
      ('She owes {string}', StepKind.sensor),
    ]);
    final docs = [
      parse('varar/fees.md', '# Fees\n\nMaya borrows "Emma".\n\n[Owing](./owing.md)\n'),
      parse('varar/owing.md', '# Owing\n\nShe owes "£2.50".\n'),
    ];
    final p = plan(docs[0], registry, buildWorkspace(docs));
    expect(
      [for (final s in p.examples.first.steps) s.stepDef.kind],
      [StepKind.stimulus, StepKind.sensor],
    );
    expect(p.diagnostics, isEmpty);
  });

  // ---- Example boundaries (ADR 0012, ADR 0022) ----

  List<List<String>> stepsOf(String source) {
    final registry = registryOf([
      ('I have {int} in my account', StepKind.stimulus),
      ('I withdraw {int}', StepKind.stimulus),
      ('I should have {int} left', StepKind.sensor),
    ]);
    final result = plan(parse('m.md', source), registry, emptyWorkspace());
    return [
      for (final e in result.examples) [for (final s in e.steps) s.text],
    ];
  }

  test('consecutive matching paragraphs are an example each', () {
    const source = 'I have 100 in my account.\n\nI withdraw 40.\n\nI should have 60 left.';
    expect(stepsOf(source), [
      ['I have 100 in my account'],
      ['I withdraw 40'],
      ['I should have 60 left'],
    ]);
  });

  test('the items of a list are the steps of one example', () {
    const source = '- I have 100 in my account.\n- I withdraw 40.\n- I should have 60 left.';
    expect(stepsOf(source), [
      ['I have 100 in my account', 'I withdraw 40', 'I should have 60 left'],
    ]);
  });

  test(
    'a list after a matching paragraph starts a new example, and so does a paragraph after a list',
    () {
      const source =
          'I have 100 in my account.\n\n- I withdraw 40.\n- I should have 60 left.\n\nI withdraw 40.';
      expect(stepsOf(source), [
        ['I have 100 in my account'],
        ['I withdraw 40', 'I should have 60 left'],
        ['I withdraw 40'],
      ]);
    },
  );

  test('a matching paragraph after a table or a doc string continues the example', () {
    const table = 'I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.';
    const fence = 'I have 100 in my account.\n\n```\ntext\n```\n\nI withdraw 40.';
    for (final source in [table, fence]) {
      expect(stepsOf(source), [
        ['I have 100 in my account', 'I withdraw 40'],
      ]);
    }
  });

  test('only the paragraph straight after a table continues the example', () {
    const source =
        'I have 100 in my account.\n\n| a |\n| - |\n| 1 |\n\nI withdraw 40.\n\nI should have 60 left.';
    expect(stepsOf(source), [
      ['I have 100 in my account', 'I withdraw 40'],
      ['I should have 60 left'],
    ]);
  });
}
