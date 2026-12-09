import 'registry.dart';
import 'step_index.dart';

final class Hit {
  const Hit({
    required this.stepDef,
    required this.matchStart,
    required this.matchEnd,
    required this.args,
    required this.paramSpans,
    required this.formats,
  });
  final StepRegistration stepDef;
  final int matchStart;
  final int matchEnd;
  final List<Object?> args;

  /// The whole matched notation for each parameter, including any surrounding
  /// delimiters — `"hi there"` with its quotes for {string}.
  final List<(int, int)> paramSpans;

  /// Each argument's parameter-type display formatter (or null), aligned 1:1
  /// with [args].
  final List<ParameterFormat?> formats;

  String get expression => stepDef.expression;

  /// This hit with every offset moved through [at] (e.g. from sentence text
  /// to block text).
  Hit mapped(int Function(int) at) => Hit(
    stepDef: stepDef,
    matchStart: at(matchStart),
    matchEnd: at(matchEnd),
    args: args,
    paramSpans: [for (final (s, e) in paramSpans) (at(s), at(e))],
    formats: formats,
  );
}

/// Every place a step expression matches inside `sentence`, in registration
/// order. `index` only narrows which steps are tried and never changes the
/// answer.
List<Hit> findHits(String sentence, Registry registry, [StepIndex? index]) {
  final hits = <Hit>[];
  final positions =
      index != null
          ? candidateSteps(index, [for (final s in registry.steps) s.scan], sentence)
          : [for (var i = 0; i < registry.steps.length; i++) i];
  for (final position in positions) {
    final step = registry.steps[position];
    for (final m in step.scan.regexp.allMatches(sentence)) {
      final text = m.group(0)!;
      final matched = step.compiled.match(text);
      hits.add(
        Hit(
          stepDef: step,
          matchStart: m.start,
          matchEnd: m.end,
          args: [for (final a in matched ?? const []) a.getValue()],
          paramSpans:
              matched == null
                  ? const []
                  : [
                    for (final (s, e) in step.compiled.paramSpans(text)) (m.start + s, m.start + e),
                  ],
          formats: [
            for (final a in matched ?? const []) registry.formats[a.parameterType.name ?? ''],
          ],
        ),
      );
    }
  }
  return hits;
}

final class AmbiguityCollision {
  const AmbiguityCollision(this.matchStart, this.matchEnd, this.candidates);
  final int matchStart;
  final int matchEnd;
  final List<Hit> candidates;
}

/// Either the steps a sentence resolves to, or the collisions that make it
/// ambiguous (exactly one of the two is non-empty, or both are empty).
final class ResolvedSteps {
  const ResolvedSteps.ok(this.steps) : collisions = const [];
  const ResolvedSteps.ambiguous(this.collisions) : steps = const [];
  final List<Hit> steps;
  final List<AmbiguityCollision> collisions;
  bool get isAmbiguous => collisions.isNotEmpty;
}

ResolvedSteps resolveHits(List<Hit> hits) {
  if (hits.isEmpty) return const ResolvedSteps.ok([]);
  // Earliest start first, longest first on a tie. List.sort is not stable in
  // Dart, so the original position breaks remaining ties — the order ties read
  // in an ambiguity diagnostic.
  final order = [for (var i = 0; i < hits.length; i++) i]..sort((x, y) {
    final a = hits[x];
    final b = hits[y];
    if (a.matchStart != b.matchStart) return a.matchStart - b.matchStart;
    final byLength = (b.matchEnd - b.matchStart) - (a.matchEnd - a.matchStart);
    return byLength != 0 ? byLength : x - y;
  });
  final sorted = [for (final i in order) hits[i]];

  final collisions = <AmbiguityCollision>[];
  for (var i = 0; i < sorted.length; i++) {
    final here = sorted[i];
    final tied = <Hit>[here];
    var j = i + 1;
    while (j < sorted.length) {
      final candidate = sorted[j];
      if (candidate.matchStart == here.matchStart &&
          candidate.matchEnd - candidate.matchStart == here.matchEnd - here.matchStart) {
        tied.add(candidate);
        j++;
      } else {
        break;
      }
    }
    if (tied.length > 1) {
      collisions.add(AmbiguityCollision(here.matchStart, here.matchEnd, tied));
    }
    i = j - 1;
  }
  if (collisions.isNotEmpty) return ResolvedSteps.ambiguous(collisions);

  final steps = <Hit>[];
  var cursor = -1;
  for (final hit in sorted) {
    if (hit.matchStart < cursor) continue;
    steps.add(hit);
    cursor = hit.matchEnd;
  }
  return ResolvedSteps.ok(steps);
}
