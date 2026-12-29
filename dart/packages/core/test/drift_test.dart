// A translation of typescript/packages/core/tests/drift.test.ts. Drift has no
// conformance golden (bundles carry no baseline), so it is the one core
// feature gated by its unit tests.
import 'dart:convert';

import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

// A minimal in-memory BaselineStore.
final class MemoryStore implements BaselineStore {
  MemoryStore([this.contents]);
  String? contents;
  @override
  String? read() => contents;
  @override
  void write(String contents) => this.contents = contents;
}

// Drift carries a full paragraph span; pin only the stable name+line.
List<(String, int)> bare(List<Drift> drifts) => [for (final d in drifts) (d.name, d.line)];

Registry withSteps(List<(String, StepKind)> steps) {
  var r = createRegistry();
  for (var i = 0; i < steps.length; i++) {
    r = addStep(
      r,
      expression: steps[i].$1,
      expressionSourceFile: 'steps.dart',
      expressionSourceLine: i + 1,
      kind: steps[i].$2,
      handler: (state, args) => null,
    );
  }
  return r;
}

// Registry with a single withdraw step; pass `false` for an empty registry
// (the step was renamed/deleted).
Registry reg([bool withStep = true]) =>
    withSteps([if (withStep) ('I withdraw {int}', StepKind.stimulus)]);

Registry romanReg([bool withStep = true]) =>
    withSteps([if (withStep) ('a decimal and a roman number', StepKind.sensor)]);

Registry depositWithdrawReg([bool withDeposit = true]) => withSteps([
  if (withDeposit) ('I deposit {int}', StepKind.stimulus),
  ('I withdraw {int}', StepKind.stimulus),
]);

Registry marketReg([bool withBuy = true]) => withSteps([
  ('the market is open', StepKind.stimulus),
  if (withBuy) ('I buy {int} shares', StepKind.stimulus),
]);

ExecutionPlan planOf(Doc doc, Registry registry, [OathWorkspace? workspace]) =>
    plan(doc, registry, workspace ?? emptyWorkspace());

Map<String, List<String>> paragraphsOf(LockFile? lock) => {
  for (final e in lock!.oaths.entries) e.key: e.value.paragraphs,
};

const romanSource =
    'Each row gives a decimal and a roman number:\n\n| decimal | roman |\n| ------: | :---- |\n| 3 | III |\n| 9 | IX |\n';

const hoisted =
    '## The market\n\nNow the market is open.\n\n## Buying\n\n[The market](#the-market)\n\nI buy 3 shares.\n';

void main() {
  test('liveExamples records one entry per example-producing paragraph', () {
    final doc = parse('w.md', 'I withdraw 40.');
    expect(liveExamples(doc, planOf(doc, reg())), ['I withdraw 40']);
  });

  test('a never-matched paragraph is not recorded as a live example', () {
    final doc = parse('w.md', 'Just some prose.');
    expect(liveExamples(doc, planOf(doc, reg())), isEmpty);
  });

  test('deriveOathBaseline records the live paragraph texts, and nothing else', () {
    final doc = parse('w.md', 'I withdraw 40.');
    expect(deriveOathBaseline(doc, planOf(doc, reg())).paragraphs, ['I withdraw 40']);
  });

  test('no baseline (first run) means no drift', () {
    final doc = parse('w.md', 'I withdraw 40.');
    expect(detectDrift(null, doc, planOf(doc, reg())), isEmpty);
  });

  test('an unchanged oath run against unchanged steps has no drift', () {
    final doc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, reg()));
    expect(detectDrift(baseline, doc, planOf(doc, reg())), isEmpty);
  });

  test('a renamed/deleted step definition drifts (Markdown unchanged)', () {
    final doc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, reg(true)));
    final drift = detectDrift(baseline, doc, planOf(doc, reg(false)));
    expect(bare(drift), [('I withdraw 40', 1)]);
  });

  test('an in-place typo drifts', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    // Typo on the same line: no longer matches "I withdraw {int}".
    final afterDoc = parse('w.md', 'I withdrraw 40.');
    expect(bare(detectDrift(baseline, afterDoc, planOf(afterDoc, reg()))), [('I withdraw 40', 1)]);
  });

  test('a deleted paragraph is not drift', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', '');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('a newly added prose paragraph is not drift', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', 'I withdraw 40.\n\nSome new narration.');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('moving an example (unchanged text) never drifts, wherever it lands', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.\n\nI withdraw 10.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', 'I withdraw 10.\n\nI withdraw 40.');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('moving AND rewording an example that still matches does not drift', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.\n\nI withdraw 10.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', 'I withdraw 11.\n\nI withdraw 40.');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('move + reword + prose landing on the old line does not false-positive', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', 'Just some notes.\n\nI withdraw 41.');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('a paragraph rewritten past recognition is a remove+add, not drift', () {
    final beforeDoc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(beforeDoc, planOf(beforeDoc, reg()));
    final afterDoc = parse('w.md', 'The branch closed years ago.');
    expect(detectDrift(baseline, afterDoc, planOf(afterDoc, reg())), isEmpty);
  });

  test('a header-bound table records its binding paragraph once', () {
    final doc = parse('r.md', romanSource);
    // Two rows run, but the baseline records the single binding paragraph.
    expect(liveExamples(doc, planOf(doc, romanReg())), [
      'Each row gives a decimal and a roman number:',
    ]);
  });

  test('a header-bound binding paragraph that stops matching drifts', () {
    final doc = parse('r.md', romanSource);
    final baseline = deriveOathBaseline(doc, planOf(doc, romanReg(true)));
    final drift = detectDrift(baseline, doc, planOf(doc, romanReg(false)));
    expect(bare(drift), [('Each row gives a decimal and a roman number:', 1)]);
  });

  test('a drift carries the drifted paragraph span', () {
    const source = 'Some prose first.\n\nI withdraw 40.';
    final doc = parse('w.md', source);
    final baseline = deriveOathBaseline(doc, planOf(doc, reg(true)));
    final drift = detectDrift(baseline, doc, planOf(doc, reg(false))).single;
    expect(drift.line, 3);
    expect(drift.span.startLine, 3);
    expect(source.substring(drift.span.startOffset, drift.span.endOffset), 'I withdraw 40.');
  });

  test('driftDiagnostics projects drift onto error-severity diagnostics', () {
    final doc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, reg(true)));
    final diag = driftDiagnostics(detectDrift(baseline, doc, planOf(doc, reg(false)))).single;
    expect(diag.severity, Severity.error);
    expect(diag.code, 'drift');
    expect(diag.message, contains('I withdraw 40'));
    expect(diag.span.startLine, 1);
  });

  test('reconcileDrift records a baseline on the first run and reports no drift', () async {
    final doc = parse('w.md', 'I withdraw 40.');
    final store = MemoryStore();
    final result = await reconcileDrift(
      store: store,
      oathPath: 'w.md',
      doc: doc,
      plan: planOf(doc, reg()),
    );
    expect(result.drifts, isEmpty);
    expect(paragraphsOf(parseLockFile(store.contents!)), {
      'w.md': ['I withdraw 40'],
    });
  });

  test('reconcileDrift reports drift and preserves the baseline (stays red)', () async {
    final doc = parse('w.md', 'I withdraw 40.');
    final store = MemoryStore();
    await reconcileDrift(store: store, oathPath: 'w.md', doc: doc, plan: planOf(doc, reg(true)));
    final before = store.contents;
    final result = await reconcileDrift(
      store: store,
      oathPath: 'w.md',
      doc: doc,
      plan: planOf(doc, reg(false)),
    );
    expect(bare(result.drifts), [('I withdraw 40', 1)]);
    expect(store.contents, before);
  });

  test('reconcileDrift in update mode accepts drift and re-records the baseline', () async {
    final doc = parse('w.md', 'I withdraw 40.');
    final store = MemoryStore();
    await reconcileDrift(store: store, oathPath: 'w.md', doc: doc, plan: planOf(doc, reg(true)));
    final result = await reconcileDrift(
      store: store,
      oathPath: 'w.md',
      doc: doc,
      plan: planOf(doc, reg(false)),
      update: true,
    );
    expect(result.drifts, isEmpty);
    expect(paragraphsOf(parseLockFile(store.contents!)), {'w.md': <String>[]});
  });

  test('parseLockFile round-trips a valid lock', () {
    const lock = LockFile({
      'library.md': OathBaseline(['I check out', 'I return it', 'I check out']),
      'consumed.md': OathBaseline([]),
    });
    expect(paragraphsOf(parseLockFile(stringifyLockFile(lock))), paragraphsOf(lock));
  });

  test('stringifyLockFile writes one paragraph per line, paths sorted, a bare path for none', () {
    const lock = LockFile({
      'zebra.md': OathBaseline(['I stripe', 'I gallop']),
      'alpha.md': OathBaseline([]),
    });
    expect(
      stringifyLockFile(lock),
      '$lockHeader\nalpha.md\nzebra.md\tI stripe\nzebra.md\tI gallop\n',
    );
  });

  test('parseLockFile ignores blank and comment lines, and CRLF line endings', () {
    const text = '$lockHeader\r\n\r\n# a note\r\nw.md\tI withdraw 40\r\n';
    expect(paragraphsOf(parseLockFile(text)), {
      'w.md': ['I withdraw 40'],
    });
  });

  test('parseLockFile rejects malformed input', () {
    expect(parseLockFile('not a lock'), isNull);
    expect(parseLockFile('w.md\tI withdraw 40\n'), isNull); // no header
    expect(parseLockFile('$lockHeader\n\tI withdraw 40\n'), isNull); // no path
    expect(parseLockFile('{}'), isNull); // JSON, but not a version 2 lock
    expect(parseLockFile('{"version":1,"specs":{}}'), isNull); // old version-1 format
  });

  // ADR 0017: a version 2 varar.lock.json still reads while a project migrates.
  test('parseLockFile reads a version 2 varar.lock.json as paragraph texts', () {
    final legacy = jsonEncode({
      'version': 2,
      'oaths': {
        'w.md': {
          'sourceHash': 'fnv1a:1a2b3c4d',
          'examples': [
            {'name': 'I withdraw 40', 'line': 1},
            {'name': 'I withdraw 10', 'line': 3},
          ],
        },
      },
    });
    expect(paragraphsOf(parseLockFile(legacy)), {
      'w.md': ['I withdraw 40', 'I withdraw 10'],
    });
  });

  test('repeated paragraphs that stop matching each drift at their own occurrence', () {
    final doc = parse('w.md', 'I withdraw 40.\n\n---\n\nI withdraw 40.\n\n---\n\nI withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, reg(true)));
    expect(baseline.paragraphs, ['I withdraw 40', 'I withdraw 40', 'I withdraw 40']);
    final drift = detectDrift(baseline, doc, planOf(doc, reg(false)));
    expect(bare(drift), [('I withdraw 40', 1), ('I withdraw 40', 5), ('I withdraw 40', 9)]);
  });

  test('a lock listing a paragraph more often than the document has it reuses the last copy', () {
    final doc = parse('w.md', 'I withdraw 40.');
    const baseline = OathBaseline(['I withdraw 40', 'I withdraw 40']);
    final drift = detectDrift(baseline, doc, planOf(doc, reg(false)));
    expect(bare(drift), [('I withdraw 40', 1), ('I withdraw 40', 1)]);
  });

  // ---- Merged examples keep per-paragraph drift granularity (ADR 0012, ADR 0022) ----

  test('two list items that merge into one example are each a live baseline entry', () {
    final doc = parse('w.md', '- I deposit 100.\n- I withdraw 40.');
    final merged = planOf(doc, depositWithdrawReg());
    expect(merged.examples, hasLength(1));
    expect(liveExamples(doc, merged), ['I deposit 100', 'I withdraw 40']);
  });

  // ADR 0022: the baseline lists paragraphs, not examples, so it is the same
  // whether two paragraphs are one example or two.
  test('two paragraphs that are two examples leave the same baseline as when they were one', () {
    final doc = parse('w.md', 'I deposit 100.\n\nI withdraw 40.');
    final split = planOf(doc, depositWithdrawReg());
    expect(split.examples, hasLength(2));
    expect(liveExamples(doc, split), ['I deposit 100', 'I withdraw 40']);
    const merged = OathBaseline(['I deposit 100', 'I withdraw 40']);
    expect(detectDrift(merged, doc, split), isEmpty);
    expect(newExamples(merged, doc, split), isEmpty);
  });

  test('deleting one step def of a merged example drifts only the now-prose paragraph', () {
    final doc = parse('w.md', 'I deposit 100.\n\nI withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, depositWithdrawReg(true)));
    final drift = detectDrift(baseline, doc, planOf(doc, depositWithdrawReg(false)));
    expect(bare(drift), [('I deposit 100', 1)]);
  });

  // A lock carrying two oaths, one of which the docs globs no longer match —
  // the state a deleted or moved .md leaves behind (#70).
  String lockWithStalePath() {
    final doc = parse('w.md', 'I withdraw 40.');
    final baseline = deriveOathBaseline(doc, planOf(doc, depositWithdrawReg()));
    return stringifyLockFile(LockFile({'varar/w.md': baseline, 'w.md': baseline}));
  }

  test('pruneLockFile keeps only the paths it is given', () {
    final lock = parseLockFile(lockWithStalePath())!;
    expect(pruneLockFile(lock, ['varar/w.md']).oaths.keys, ['varar/w.md']);
  });

  test('pruneLockFile is a no-op when every path is still live', () {
    final lock = parseLockFile(lockWithStalePath())!;
    expect(paragraphsOf(pruneLockFile(lock, ['varar/w.md', 'w.md'])), paragraphsOf(lock));
  });

  test('pruneBaselines reports stale paths without update, and does not write', () async {
    final store = MemoryStore(lockWithStalePath());
    final before = store.contents;
    expect(await pruneBaselines(store: store, keepPaths: ['varar/w.md']), ['w.md']);
    expect(store.contents, before);
  });

  test('pruneBaselines drops stale paths under update', () async {
    final store = MemoryStore(lockWithStalePath());
    expect(await pruneBaselines(store: store, keepPaths: ['varar/w.md'], update: true), ['w.md']);
    expect(parseLockFile(store.contents!)!.oaths.keys, ['varar/w.md']);
  });

  test('pruneBaselines leaves a lock with no stale paths untouched', () async {
    final store = MemoryStore(lockWithStalePath());
    final before = store.contents;
    expect(
      await pruneBaselines(store: store, keepPaths: ['varar/w.md', 'w.md'], update: true),
      isEmpty,
    );
    // Byte-identical, not merely equivalent.
    expect(store.contents, before);
  });

  test('pruneBaselines is a no-op when there is no baseline yet', () async {
    final store = MemoryStore();
    expect(await pruneBaselines(store: store, keepPaths: ['varar/w.md'], update: true), isEmpty);
    expect(store.contents, isNull);
  });

  // ---- Consumed sections (ADR 0016) are neither live nor drifted (#117) ----

  test('hoisting setup into a same-file referenced section is not drift', () {
    final beforeDoc = parse('m.md', '## Buying\n\nNow the market is open. I buy 3 shares.\n');
    final baseline = deriveOathBaseline(
      beforeDoc,
      planOf(beforeDoc, marketReg(), buildWorkspace([beforeDoc])),
    );
    final doc = parse('m.md', hoisted);
    expect(detectDrift(baseline, doc, planOf(doc, marketReg(), buildWorkspace([doc]))), isEmpty);
  });

  test('a consumed section is not recorded, as when the whole file is referenced', () {
    final doc = parse('m.md', hoisted);
    final p = planOf(doc, marketReg(), buildWorkspace([doc]));
    expect(
      [for (final s in p.consumed) hoisted.substring(s.startOffset, s.endOffset)],
      ['Now the market is open.'],
    );
    expect(liveExamples(doc, p), ['[The market](#the-market)', 'I buy 3 shares']);
  });

  test('a paragraph outside the consumed section still drifts', () {
    final doc = parse('m.md', hoisted);
    final baseline = deriveOathBaseline(doc, planOf(doc, marketReg(true), buildWorkspace([doc])));
    final drift = detectDrift(baseline, doc, planOf(doc, marketReg(false), buildWorkspace([doc])));
    expect(bare(drift), [('I buy 3 shares', 9)]);
  });

  // ---- New examples: the inverse of drift (#120) ----

  const capture =
      'A buyer pays once. When the payment is captured, each owner is due their share.\n\n'
      'Maya pays, and the payment should be captured.\n';

  test('a rename that turns explanation into an example reports it as new', () {
    final doc = parse('t.md', capture);
    final before = withSteps([('the payment should be captured', StepKind.sensor)]);
    final baseline = deriveOathBaseline(doc, planOf(doc, before));
    expect(baseline.paragraphs, ['Maya pays, and the payment should be captured']);
    final after = withSteps([('the payment is captured', StepKind.sensor)]);
    final fresh = newExamples(baseline, doc, planOf(doc, after));
    expect(
      [for (final e in fresh) (e.text, e.line)],
      [('A buyer pays once. When the payment is captured, each owner is due their share', 1)],
    );
  });

  test('an example the baseline already knows, even reworded, is not new', () {
    final doc = parse('w.md', 'I withdraw 40.');
    const baseline = OathBaseline(['I withdraw 41']);
    expect(newExamples(baseline, doc, planOf(doc, reg())), isEmpty);
  });

  test('nothing is new on a first run, when there is no baseline', () {
    final doc = parse('w.md', 'I withdraw 40.');
    expect(newExamples(null, doc, planOf(doc, reg())), isEmpty);
  });

  test('the new-example notice names the oath, line and paragraph', () {
    expect(
      newExampleNotice('varar/t.md', const NewExample('When the payment is captured', 1)),
      'varar: varar/t.md:1 became an example: "When the payment is captured" — if that sentence is explanation, reword it so it matches no step',
    );
  });

  test('reconcileDrift reports new examples only when it rewrites the baseline', () async {
    final doc = parse('t.md', capture);
    final store = MemoryStore();
    final before = withSteps([('the payment should be captured', StepKind.sensor)]);
    await reconcileDrift(store: store, oathPath: 't.md', doc: doc, plan: planOf(doc, before));
    final after = withSteps([('the payment is captured', StepKind.sensor)]);
    final gated = await reconcileDrift(
      store: store,
      oathPath: 't.md',
      doc: doc,
      plan: planOf(doc, after),
    );
    expect(gated.drifts, hasLength(1));
    expect(gated.newExamples, isEmpty);
    final accepted = await reconcileDrift(
      store: store,
      oathPath: 't.md',
      doc: doc,
      plan: planOf(doc, after),
      update: true,
    );
    expect(accepted.newExamples, hasLength(1));
  });
}
