import 'ast.dart';
import 'cell_diff.dart';
import 'diagnostics.dart';
import 'errors.dart';
import 'execute.dart';
import 'failure.dart';
import 'failure_anchor.dart';
import 'plan.dart';
import 'reference.dart';
import 'registry.dart';
import 'release.dart';
import 'span.dart';

// The doc/registry/plan/trace projections the shared corpus compares. Each is
// a plain JSON value (maps, lists, strings, numbers): a port parses the golden
// and asserts deep equality, so key order and formatting are not part of the
// contract — field names and values are.

// `path/to/foo.steps.dart` → `foo.steps`. Step-def files are referenced by
// stem so one golden serves every language's fixture.
String _fileStem(String path) {
  final base = path.split(RegExp(r'[\\/]')).last;
  final dot = base.lastIndexOf('.');
  return dot <= 0 ? base : base.substring(0, dot);
}

Map<String, Object?> toDocArtifact(Doc doc) => {
  'path': doc.path,
  'examples': [for (final e in doc.examples) e.toJson()],
  'orphanAttachments': [for (final b in doc.orphanAttachments) b.toJson()],
  'headings': [for (final h in doc.headings) h.toJson()],
  // The tag comments and what each tags (ADR 0020).
  'tagComments': [for (final c in doc.tagComments) c.toJson()],
};

Map<String, Object?> toRegistryArtifact(Registry registry) => {
  'steps': [
    for (final s in registry.steps)
      {'expression': s.expression, 'parameterTypeNames': s.compiled.parameterTypeNames},
  ],
  'parameterTypes': [
    for (final p in registry.parameterTypeDefs) {'name': p.name, 'regexp': p.regexp},
  ],
  // The media types a comparator is registered for (ADR 0023), sorted. Absent
  // when the bundle registers none.
  if (registry.comparators.isNotEmpty)
    'comparators': [for (final c in registry.comparators) c.mediaType]..sort(),
};

Map<String, Object?> toPlanArtifact(ExecutionPlan plan) => {
  'examples': [
    for (final ex in plan.examples)
      {
        'name': ex.name,
        'key': ex.key,
        'scopeStack': ex.scopeStack,
        'span': ex.span.toJson(),
        'tags': ex.tags,
        'expectedOutcome': ex.expectedFail ? 'fail' : 'pass',
        if (ex.expectedErrorMessage != null) 'expectedErrorMessage': ex.expectedErrorMessage,
        'steps': [for (final step in ex.steps) _stepArtifact(step)],
      },
  ],
  'diagnostics': [
    for (final d in plan.diagnostics)
      {'code': d.code, 'severity': d.severity.name, 'span': d.span.toJson()},
  ],
};

Map<String, Object?> _stepArtifact(PlannedStep step) {
  final names = step.stepDef.compiled.parameterTypeNames;
  final docString = step.docString;
  final image = step.image;
  return {
    'text': step.text,
    'matchSpan': step.matchSpan.toJson(),
    'paramSpans': [for (final s in step.paramSpans) s.toJson()],
    'matchedExpression': step.stepDef.expression,
    'args': [
      for (var i = 0; i < step.paramTexts.length; i++)
        {'value': step.paramTexts[i], 'parameterType': i < names.length ? names[i] : null},
    ],
    // Present only on a step a reference block spliced in (ADR 0016).
    if (step.docPath != null) 'docPath': step.docPath,
    if (step.dataTable != null) 'dataTable': step.dataTable!.toJson(),
    if (docString != null)
      'docString': {
        'content': docString.content,
        'contentType': docString.contentType,
        'span': docString.span.toJson(),
      },
    // The planned image without its comparator, which is a function.
    if (image != null)
      'image': {
        'target': image.target,
        'alt': image.alt,
        'span': image.span.toJson(),
        if (image.path != null) 'path': image.path,
        if (image.mediaType != null) 'mediaType': image.mediaType,
        if (image.title != null) 'title': image.title,
      },
  };
}

/// `line` is the failing step's own 1-based line and `anchor` is where the
/// failure points. `message` is projected only for the kinds the CORE
/// generates, so the corpus pins their wording across ports; `thrown` messages
/// come from user handlers and language runtimes, which differ legitimately.
Map<String, Object?> toFailureArtifact(Object? error, Span matchSpan) {
  final cause = error is StepFailure ? error.error : error;
  final base = <String, Object?>{
    'line': matchSpan.startLine,
    'anchor': failureAnchor(cause, matchSpan).toJson(),
  };
  return switch (cause) {
    CellMismatchError() => {
      'kind': 'cell-mismatch',
      ...base,
      'message': cause.message,
      'cells': [for (final c in cause.cells) _cellArtifact(c)],
    },
    ComparatorError() => {'kind': 'comparator', ...base, 'message': cause.message},
    ReturnShapeError() => {'kind': 'return-shape', ...base, 'message': cause.message},
    UnexpectedPassError() => {'kind': 'unexpected-pass', ...base, 'message': cause.message},
    _ => {'kind': 'thrown', ...base},
  };
}

// As in the run result (ADR 0023): the media type when the actual side is a
// file, and how the two sides differ.
Map<String, Object?> _cellArtifact(CellMismatch c) {
  final wire = cellFailure(c);
  return {
    'label': c.label,
    'expected': c.expected.text,
    'actual': c.actual.text,
    'span': c.span.toJson(),
    if (wire.replacement != null) 'replacement': wire.replacement,
    if (wire.mediaType != null) 'mediaType': wire.mediaType,
    if (wire.difference != null) 'difference': wire.difference!.toJson(),
  };
}

final class BundleArtifacts {
  const BundleArtifacts({
    required this.doc,
    required this.registry,
    required this.plan,
    required this.trace,
  });
  final Map<String, Object?> doc;
  final Map<String, Object?> registry;
  final Map<String, Object?> plan;
  final Map<String, Object?> trace;
}

/// Plan and run one bundle, projecting all four artifacts. `workspace` holds
/// the other oaths in the bundle, for one whose oath references them.
/// [releaseContext] releases what each example's state acquired (ADR 0021).
/// [levels] is the bundle's `diagnostics.json`, when it has one: the level of
/// each configurable diagnostic, as varar.config.json's `diagnostics` gives it.
Future<BundleArtifacts> runConformance(
  Doc doc,
  Registry registry,
  CreateContext createContext, {
  ReleaseContext? releaseContext,
  OathWorkspace? workspace,
  DiagnosticLevels levels = const {},
}) async {
  final execution = plan(doc, registry, workspace ?? emptyWorkspace(), levels);
  final observed = <int, List<StepObservation>>{};
  final queue = collectExamples(
    execution,
    createContext: createContext,
    releaseContext: releaseContext,
    observer: (o) => (observed[o.exampleIndex] ??= []).add(o),
  );
  final traceExamples = <Map<String, Object?>>[];
  for (var k = 0; k < queue.length; k++) {
    final name = queue[k].name;
    var outcome = 'pass';
    var released = const <ReleaseFailure>[];
    try {
      await queue[k].run();
    } catch (err) {
      outcome = 'fail';
      released = readReleaseFailures(err);
    }
    final planned = execution.examples[k];
    final obs = observed[k] ?? const <StepObservation>[];
    final steps = <Map<String, Object?>>[];
    for (var i = 0; i < planned.steps.length; i++) {
      final step = planned.steps[i];
      final matches = [
        for (final o in obs)
          if (o.ordinal == i + 1) o,
      ];
      StepObservation? o;
      for (final m in matches) {
        if (!m.passed) {
          o = m;
          break;
        }
      }
      o ??= matches.isEmpty ? null : matches.last;
      final stepOutcome = o == null ? 'skipped' : (o.passed ? 'pass' : 'fail');
      steps.add({
        'exampleName': name,
        'ordinal': i + 1,
        'stepText': step.text,
        'matchedExpression': step.stepDef.expression,
        'contextKey': {
          'exampleName': name,
          'stepFile': _fileStem(step.stepDef.expressionSourceFile),
        },
        'outcome': stepOutcome,
        if (stepOutcome == 'fail') 'failure': toFailureArtifact(o?.failure, step.matchSpan),
      });
    }
    // The example's first line in this oath, as the run result has it: a step a
    // reference block spliced in has its line in another document. A release
    // error has no step, so it is placed there. Unlike a step's `thrown`, its
    // message IS pinned: the bundle's step files throw the same text in every
    // port, and the message is how the trace tells which release failed.
    final firstStep =
        planned.steps.where((s) => s.docPath == null).firstOrNull ?? planned.steps.firstOrNull;
    final firstLine = firstStep?.matchSpan.startLine ?? 0;
    traceExamples.add({
      'name': name,
      'outcome': outcome,
      'steps': steps,
      if (released.isNotEmpty)
        'releaseFailures': [
          for (final r in released) {'kind': 'thrown', 'line': firstLine, 'message': r.message},
        ],
    });
  }
  return BundleArtifacts(
    doc: toDocArtifact(doc),
    registry: toRegistryArtifact(registry),
    plan: toPlanArtifact(execution),
    trace: {'examples': traceExamples},
  );
}
