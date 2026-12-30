import 'dart:io';

import 'package:varar_core/varar_core.dart';

/// Plan one oath. `workspace` carries every other oath in the project plus the
/// sections a reference block consumes (ADR 0016); it is required because an
/// adapter that omitted it would run consumed sections as standalone examples,
/// which is green and wrong. [levels] is the config's `diagnostics`: the level
/// of each configurable diagnostic.
ExecutionPlan planOath(
  String path,
  String source,
  Registry registry,
  OathWorkspace workspace, [
  DiagnosticLevels levels = const {},
]) => plan(parse(path, source), registry, workspace, levels);

/// The per-example display names: each example's planned name (ADR 0017).
/// Names are unique within an oath except for header-bound rows, which can
/// repeat across tables; those get a `[n]` suffix so every test stays
/// addressable.
List<String> exampleNames(ExecutionPlan plan) {
  final seen = <String, int>{};
  return [
    for (final ex in plan.examples)
      () {
        final n = seen[ex.name] ?? 0;
        seen[ex.name] = n + 1;
        return n == 0 ? ex.name : '${ex.name}[$n]';
      }(),
  ];
}

/// The 1-based lines of an example's steps IN THIS OATH, in order. A step a
/// reference block spliced in from another oath (ADR 0016) contributes none:
/// its line belongs to that document.
List<int> exampleLines(PlannedExample example) {
  final lines = <int>[];
  for (final step in example.steps) {
    if (step.docPath != null) continue;
    final line = step.matchSpan.startLine;
    if (lines.isEmpty || lines.last != line) lines.add(line);
  }
  return lines;
}

/// The source of every oath this plan's steps were spliced in from (ADR 0016),
/// by path. Their hashes go in the run record.
Map<String, String> referencedSources(ExecutionPlan plan, OathWorkspace workspace) => {
  for (final example in plan.examples)
    for (final step in example.steps)
      if (step.docPath != null && workspace.docs[step.docPath] != null)
        step.docPath!: workspace.docs[step.docPath]!.source,
};

/// The path a comparator can open for an image block's file (ADR 0023): the
/// image's path from the project root, under [root] — the directory
/// varar.config.json is in.
String Function(String path) imageResolver(String root) =>
    (path) => [root, ...path.split('/')].join(Platform.pathSeparator);
