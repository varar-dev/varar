import 'ast.dart';
import 'cell_diff.dart';
import 'comparator.dart';
import 'diagnostics.dart';
import 'matcher.dart';
import 'media_type.dart';
import 'reference.dart';
import 'registry.dart';
import 'sentences.dart';
import 'span.dart';
import 'step_index.dart';
import 'step_role.dart';

final class ExecutionPlan {
  const ExecutionPlan({
    required this.doc,
    required this.examples,
    required this.diagnostics,
    required this.consumed,
  });
  final Doc doc;
  final List<PlannedExample> examples;
  final List<Diagnostic> diagnostics;

  /// The spans of the candidate paragraphs left out because a reference block
  /// consumes the section they sit in (ADR 0016). Drift treats them as neither
  /// live nor drifted (#117).
  final List<Span> consumed;
}

final class PlannedExample {
  const PlannedExample({
    required this.name,
    required this.key,
    required this.scopeStack,
    required this.span,
    required this.steps,
    required this.tags,
    this.headerBinding,
    this.rowChecks,
    this.expectedFail = false,
    this.expectedErrorMessage,
  });

  /// What a report shows (ADR 0017). Presentation only — never an identity.
  final String name;

  /// The example's identity: its first paragraph's normalised text.
  final String key;

  /// Heading texts above this example, outer→inner.
  final List<String> scopeStack;
  final Span span;
  final List<PlannedStep> steps;

  /// The example's tags (ADR 0020): those of the paragraphs it is made of, of
  /// the sections enclosing it and of the oath — sorted, de-duplicated. Not
  /// part of its name or key: adding or removing a tag is never drift.
  final List<String> tags;

  /// Present when this example is one row of a header-bound table.
  final HeaderBinding? headerBinding;

  /// Present on each row of a header-bound table: one check per column.
  final List<RowCheck>? rowChecks;

  /// Set when the example carries an `error` fence: it is expected to fail.
  final bool expectedFail;

  /// A substring the actual failure's message must contain.
  final String? expectedErrorMessage;

  PlannedExample _named(String name) => PlannedExample(
    name: name,
    key: key,
    scopeStack: scopeStack,
    span: span,
    steps: steps,
    tags: tags,
    headerBinding: headerBinding,
    rowChecks: rowChecks,
    expectedFail: expectedFail,
    expectedErrorMessage: expectedErrorMessage,
  );
}

/// The binding paragraph above a header-bound table, shared by every row.
final class HeaderBinding {
  const HeaderBinding({
    required this.matchSpan,
    required this.paramSpans,
    required this.headerCellSpans,
    required this.stepDef,
  });
  final Span matchSpan;
  final List<Span> paramSpans;
  final List<Span> headerCellSpans;
  final StepRegistration stepDef;
}

final class DocString {
  const DocString({required this.content, required this.contentType, required this.span});
  final String content;
  final String contentType;
  final Span span;
}

/// An image block as planned (ADR 0023). [path] is the file from the project
/// root — the target resolved against the oath; the root is the directory
/// varar.config.json is in, and a path that starts with `../` climbs out of
/// it. [path] is null when the target is not a relative file, [mediaType] when
/// the extension does not say; either fails the step when it runs. [span] is
/// the target as written: where a mismatch is anchored. [comparator] is the
/// project's comparator for [mediaType], resolved here like a step's
/// definition is; null when the project registered none for it.
final class PlannedImage {
  const PlannedImage({
    required this.target,
    required this.alt,
    required this.span,
    this.path,
    this.mediaType,
    this.title,
    this.comparator,
  });
  final String target;
  final String? path;
  final String? mediaType;
  final String alt;
  final String? title;
  final Span span;
  final ComparatorRegistration? comparator;
}

final class PlannedStep {
  const PlannedStep({
    required this.text,
    required this.matchSpan,
    required this.paramSpans,
    required this.paramTexts,
    required this.stepDef,
    required this.args,
    required this.formats,
    this.docPath,
    this.dataTable,
    this.docString,
    this.image,
  });
  final String text;
  final Span matchSpan;

  /// Set only when this step was spliced in from another oath by a reference
  /// block (ADR 0016): the path of the document its spans belong to.
  final String? docPath;

  /// Whole matched notation per parameter, incl. delimiters.
  final List<Span> paramSpans;

  /// The text those spans cover, sliced at plan time from the document the
  /// step was written in.
  final List<String> paramTexts;
  final StepRegistration stepDef;
  final List<Object?> args;
  final List<ParameterFormat?> formats;
  final Table? dataTable;
  final DocString? docString;

  /// The image block after the step (ADR 0023): the handler's last argument,
  /// and for a sensor its last comparison slot.
  final PlannedImage? image;

  PlannedStep _with({
    Span? matchSpan,
    List<Object?>? args,
    String? docPath,
    Table? dataTable,
    DocString? docString,
    PlannedImage? image,
  }) => PlannedStep(
    text: text,
    matchSpan: matchSpan ?? this.matchSpan,
    paramSpans: paramSpans,
    paramTexts: paramTexts,
    stepDef: stepDef,
    args: args ?? this.args,
    formats: formats,
    docPath: docPath ?? this.docPath,
    dataTable: dataTable ?? this.dataTable,
    docString: docString ?? this.docString,
    image: image ?? this.image,
  );
}

/// AST + registry → the execution plan. `workspace` carries every oath in the
/// project plus which sections a reference block consumes (ADR 0016); pass
/// [emptyWorkspace] to plan a document in isolation. [levels] is the level of
/// each configurable diagnostic — varar.config.json's `diagnostics`; a code
/// left out has its default level.
ExecutionPlan plan(
  Doc doc,
  Registry registry,
  OathWorkspace workspace, [
  DiagnosticLevels levels = const {},
]) {
  final diagnostics = <Diagnostic>[];
  final ctx = _PlanContext(registry);
  // A section another oath references stops being a standalone example: it
  // runs where it is referenced, not here.
  bool consumed(Example ex) =>
      ex.scopeStack.any((h) => workspace.referenced.contains(sectionKey(doc.path, slugify(h)))) ||
      workspace.referenced.contains(sectionKey(doc.path, ''));

  // Phase 1: plan each candidate paragraph independently into a "unit".
  final units = [
    for (var index = 0; index < doc.examples.length; index++)
      if (!consumed(doc.examples[index]))
        (index, _planCandidate(doc.examples[index], doc, ctx, diagnostics)),
  ];

  // ADR 0020: the candidates a tag comment sits directly above, and that
  // comment's span, to report a tag that ends up tagging nothing or merging
  // into the example before it.
  final taggedBy = <int, Span>{};
  for (final c in doc.tagComments) {
    if (c.target == TagTarget.nothing) diagnostics.add(tagAttachesToNothing(span: c.span));
    final example = c.example;
    if (c.target == TagTarget.example && example != null) taggedBy[example] = c.span;
  }

  // Phase 2: group adjacent candidates into examples. A matching candidate
  // starts a new example, unless the candidate before it leaves the example
  // open (ADR 0022): one that ends with a table or doc string, a reference
  // block, or a list item when this one is a list item too. A reference block
  // itself always joins the open example. A heading or `---` between two
  // candidates always starts a new one. A non-matching candidate (prose) is a
  // delimiter: it closes the open example and is dropped. A header-bound table
  // candidate is standalone — it already emits one example per row.
  final examples = <PlannedExample>[];
  _Merged? open;
  // What the last candidate of the open example lets join it.
  var carry = _Carry.none;
  bool joins(_StepsUnit unit) =>
      open != null &&
      !unit.precededByDelimiter &&
      (carry == _Carry.any || (carry == _Carry.list && unit.listItem));
  void flush() {
    final merged = open;
    if (merged != null) examples.add(merged.finish(ctx.linesOf(doc)));
    open = null;
    carry = _Carry.none;
  }

  for (final (index, unit) in units) {
    final tagComment = taggedBy[index];
    switch (unit) {
      case _HeaderBoundUnit():
        flush();
        examples.addAll(unit.rows);
      case _ReferenceUnit():
        // Splice the referenced section's steps in at this position. Only the
        // reference block itself is subject to the delimiter rule; everything
        // it splices in belongs to the same sequence.
        final resolved = _resolveReference(unit, doc, ctx, workspace, diagnostics, const []);
        for (var i = 0; i < resolved.length; i++) {
          final spliced = resolved[i];
          var current = open;
          if (current != null && (i > 0 || !unit.precededByDelimiter)) {
            current.merge(spliced, fromReference: true);
            if (i == 0) {
              // The reference block's own tags join the open example.
              current.tags = _union([current.tags, unit.tags]);
              if (tagComment != null) diagnostics.add(tagMergesIntoExample(span: tagComment));
            }
          } else {
            flush();
            // An example that OPENS with a reference is keyed by its own first
            // matching paragraph, not by the section it pulls in, and it sits
            // under THIS document's headings.
            current =
                _Merged.start(spliced)
                  ..keyFromReference = true
                  ..scopeStack = unit.scopeStack
                  ..startOffset = unit.span.startOffset
                  // A referenced section lends its steps, not its tags.
                  ..tags = unit.tags;
            open = current;
          }
          // A spliced unit's span is in the referenced document; the example's
          // span is in this one.
          current.endOffset = unit.span.endOffset;
        }
        // An example goes on after a reference block, whatever it spliced in.
        if (open != null) carry = _Carry.any;
      case _StepsUnit():
        if (!unit.matched) {
          // Prose paragraph — a delimiter. Drop it and end the open example. A
          // tag comment above it tags nothing.
          if (tagComment != null) diagnostics.add(tagAttachesToNothing(span: tagComment));
          flush();
        } else {
          if (joins(unit)) {
            open!.merge(unit);
            if (tagComment != null) diagnostics.add(tagMergesIntoExample(span: tagComment));
          } else {
            flush();
            open = _Merged.start(unit);
          }
          carry =
              unit.attached
                  ? _Carry.any
                  : unit.listItem
                  ? _Carry.list
                  : _Carry.none;
        }
    }
  }
  flush();

  // A tag comment above a heading tags a section; one that covers no example
  // tags nothing (#220). A section a reference consumes runs where it is
  // referenced, so its candidates still count as covered.
  final starts = [
    for (final ex in examples) ex.span.startOffset,
    for (final ex in doc.examples)
      if (consumed(ex)) ex.span.startOffset,
  ];
  for (final c in doc.tagComments) {
    if (c.target != TagTarget.section) continue;
    final (from, to) = _sectionRange(doc, c.span.endOffset);
    if (!starts.any((offset) => from <= offset && (to == null || offset < to))) {
      diagnostics.add(tagCoversNoExample(span: c.span));
    }
  }

  // An oath in which nothing runs (#220), unless a reference runs its
  // paragraphs elsewhere or an error above already says why.
  if (examples.isEmpty &&
      !doc.examples.any(consumed) &&
      !diagnostics.any((d) => d.severity == Severity.error)) {
    diagnostics.add(oathWithoutExamples(span: _anchorSpan(doc)));
  }

  diagnostics.addAll(_examplesWithoutSensor(examples, diagnostics, levels));

  return ExecutionPlan(
    doc: doc,
    examples: _nameExamples(examples),
    diagnostics: diagnostics,
    consumed: [
      for (final ex in doc.examples)
        if (consumed(ex)) ex.span,
    ],
  );
}

// The offsets a section spans: from the first heading at or after [offset] to
// the next heading of the same or a higher level, or (null) the end of the
// document.
(int, int?) _sectionRange(Doc doc, int offset) {
  for (var i = 0; i < doc.headings.length; i++) {
    final heading = doc.headings[i];
    if (heading.span.startOffset < offset) continue;
    for (final later in doc.headings.skip(i + 1)) {
      if (later.level <= heading.level) return (heading.span.startOffset, later.span.startOffset);
    }
    return (heading.span.startOffset, null);
  }
  return (offset, offset);
}

// Every example in which each step is a stimulus (#220), at the configured
// level. Not reported for an expected-to-fail example, whose failure is the
// outcome, or while the oath has an error: an ambiguous sentence is not
// planned, and it may be the sensor. The rows of a header-bound table share
// one diagnostic, at their binding paragraph.
List<Diagnostic> _examplesWithoutSensor(
  List<PlannedExample> examples,
  List<Diagnostic> diagnostics,
  DiagnosticLevels levels,
) {
  const code = 'example-without-sensor';
  final level = levels[code] ?? defaultDiagnosticLevels[code]!;
  if (level == DiagnosticLevel.off || diagnostics.any((d) => d.severity == Severity.error)) {
    return const [];
  }
  final severity = level == DiagnosticLevel.error ? Severity.error : Severity.warning;
  final out = <Diagnostic>[];
  final seen = <int>{};
  for (final ex in examples) {
    if (ex.expectedFail) continue;
    if (!ex.steps.every((step) => step.stepDef.kind == StepKind.stimulus)) continue;
    final span = ex.headerBinding?.matchSpan ?? ex.span;
    if (!seen.add(span.startOffset)) continue;
    out.add(exampleWithoutSensor(span: span, severity: severity));
  }
  return out;
}

// Where a diagnostic about the whole oath points: its first heading, else its
// first paragraph, else the start of the file.
Span _anchorSpan(Doc doc) =>
    doc.headings.firstOrNull?.span ??
    doc.examples.firstOrNull?.span ??
    const Span(startOffset: 0, endOffset: 0, startLine: 1, startCol: 1, endLine: 1, endCol: 1);

// ADR 0017 §1. Name every example of one oath, in document order. A
// header-bound row keeps its cell name. Any other example is named by its
// innermost heading when it is the only example under that heading chain, by
// `heading › first sentence` when it shares the chain, and by its first
// sentence when no heading encloses it. Names still equal after that get
// ` (2)`, ` (3)` … in document order.
List<PlannedExample> _nameExamples(List<PlannedExample> examples) {
  String chainOf(PlannedExample ex) => ex.scopeStack.join('\u0000');
  final sharing = <String, int>{};
  for (final ex in examples) {
    if (ex.headerBinding != null) continue;
    sharing[chainOf(ex)] = (sharing[chainOf(ex)] ?? 0) + 1;
  }
  final seen = <String, int>{};
  return [
    for (final ex in examples)
      () {
        final base = ex.headerBinding != null ? ex.name : _baseName(ex, sharing[chainOf(ex)] ?? 0);
        final n = (seen[base] ?? 0) + 1;
        seen[base] = n;
        return ex._named(n == 1 ? base : '$base ($n)');
      }(),
  ];
}

String _baseName(PlannedExample ex, int sharingChain) {
  if (ex.scopeStack.isEmpty) return _firstSentence(ex.key);
  final heading = ex.scopeStack.last;
  return sharingChain > 1 ? '$heading › ${_firstSentence(ex.key)}' : heading;
}

final _trailingTerminator = RegExp(r'[.!?]$');

// The first sentence of an example's key, without its terminator.
String _firstSentence(String key) {
  final sentences = splitSentences(key);
  final first = sentences.isEmpty ? key : sentences.first.text;
  return first.replaceFirst(_trailingTerminator, '');
}

// What one `plan` call derives once and every candidate then shares.
final class _PlanContext {
  _PlanContext(this.registry)
    : stepIndex = createStepIndex([for (final s in registry.steps) s.scan]);
  final Registry registry;
  final StepIndex stepIndex;
  final _lines = Map<Doc, LineIndex>.identity();

  LineIndex linesOf(Doc doc) => _lines[doc] ??= lineIndex(doc.source);
}

// Resolve one reference block into the step-bearing units of the section it
// names, recursively. `chain` carries the sections currently being resolved so
// a repeat is reported as a cycle.
List<_StepsUnit> _resolveReference(
  _ReferenceUnit unit,
  Doc from,
  _PlanContext ctx,
  OathWorkspace workspace,
  List<Diagnostic> diagnostics,
  List<String> chain,
) {
  final reference = unit.reference;
  final key = sectionKey(reference.path, reference.slug);
  if (chain.contains(key)) {
    diagnostics.add(referenceCycle(chain: [...chain, key], span: unit.span));
    return const [];
  }
  // A same-file reference resolves against the document being planned, which
  // is not necessarily in the workspace.
  final target = reference.path == from.path ? from : workspace.docs[reference.path];
  if (target == null) {
    diagnostics.add(referenceNotFound(text: reference.text, path: reference.path, span: unit.span));
    return const [];
  }
  // The anchor must name exactly one heading.
  if (reference.slug != '') {
    final named = [
      for (final h in target.headings)
        if (slugify(h.text) == reference.slug) h,
    ];
    if (named.length > 1) {
      diagnostics.add(
        ambiguousAnchor(
          text: reference.text,
          path: reference.path,
          slug: reference.slug,
          headingLines: [for (final h in named) h.span.startLine],
          span: unit.span,
        ),
      );
      return const [];
    }
  }
  final out = <_StepsUnit>[];
  for (final candidate in sectionCandidates(target, reference.slug)) {
    final planned = _planCandidate(candidate, target, ctx, diagnostics);
    if (planned is _ReferenceUnit) {
      out.addAll(_resolveReference(planned, target, ctx, workspace, diagnostics, [...chain, key]));
      continue;
    }
    // A header-bound table produces one example per row, which a spliced step
    // list cannot express; both it and prose are left out.
    if (planned is! _StepsUnit || !planned.matched) continue;
    out.add(planned.taggedWith(target.path, from.path));
  }
  if (out.isEmpty) {
    diagnostics.add(
      referenceEmpty(
        text: reference.text,
        path: reference.path,
        slug: reference.slug,
        span: unit.span,
      ),
    );
  }
  return out;
}

// A step-bearing candidate accumulating into one example while adjacent
// matching candidates keep merging in.
final class _Merged {
  _Merged.start(_StepsUnit unit)
    : key = unit.key,
      scopeStack = unit.scopeStack,
      startOffset = unit.span.startOffset,
      endOffset = unit.span.endOffset,
      steps = [...unit.steps],
      tags = unit.tags,
      expectedFail = unit.expectedFail,
      expectedErrorMessage = unit.expectedErrorMessage;

  String key;
  // True while the key came from a spliced (referenced) paragraph and is
  // waiting to be replaced by the example's own first matching paragraph.
  bool keyFromReference = false;
  List<String> scopeStack;
  int startOffset;
  int endOffset;
  final List<PlannedStep> steps;
  List<String> tags;
  bool expectedFail;
  String? expectedErrorMessage;

  void merge(_StepsUnit unit, {bool fromReference = false}) {
    if (keyFromReference && !fromReference) {
      key = unit.key;
      scopeStack = unit.scopeStack;
      keyFromReference = false;
    }
    endOffset = unit.span.endOffset;
    steps.addAll(unit.steps);
    // A spliced paragraph's tags belong to the section it was written in.
    if (!fromReference) tags = _union([tags, unit.tags]);
    // Any error fence in a merged part marks the whole example
    // expected-to-fail; keep the first message we see.
    if (unit.expectedFail) {
      expectedFail = true;
      expectedErrorMessage ??= unit.expectedErrorMessage;
    }
  }

  PlannedExample finish(LineIndex lines) => PlannedExample(
    // Named once the whole oath is planned (_nameExamples).
    name: key,
    key: key,
    scopeStack: scopeStack,
    span: spanAt(lines, startOffset, endOffset),
    steps: steps,
    tags: tags,
    expectedFail: expectedFail,
    expectedErrorMessage: expectedErrorMessage,
  );
}

List<String> _union(Iterable<List<String>> lists) =>
    List.unmodifiable({for (final l in lists) ...l}.toList()..sort());

// What may join the open example after its last candidate (ADR 0022): any
// matching candidate, only a list item, or nothing.
enum _Carry { any, list, none }

// One candidate paragraph, planned in isolation.
sealed class _Unit {}

final class _HeaderBoundUnit extends _Unit {
  _HeaderBoundUnit(this.rows);
  final List<PlannedExample> rows;
}

// A reference block: its whole text is a link to an oath section, whose steps
// are spliced in here (ADR 0016). Never prose.
final class _ReferenceUnit extends _Unit {
  _ReferenceUnit(this.reference, this.precededByDelimiter, this.scopeStack, this.span, this.tags);
  final Reference reference;
  final bool precededByDelimiter;
  final List<String> scopeStack;
  final Span span;
  final List<String> tags;
}

final class _StepsUnit extends _Unit {
  _StepsUnit({
    required this.matched,
    required this.precededByDelimiter,
    required this.listItem,
    required this.attached,
    required this.key,
    required this.scopeStack,
    required this.span,
    required this.steps,
    required this.tags,
    required this.expectedFail,
    required this.expectedErrorMessage,
  });
  final bool matched;
  final bool precededByDelimiter;
  // The candidate is a list item: the next item of the list joins it.
  final bool listItem;
  // A table or doc string follows the candidate's text: the next matching
  // candidate joins it.
  final bool attached;
  final String key;
  final List<String> scopeStack;
  final Span span;
  final List<PlannedStep> steps;
  final List<String> tags;
  final bool expectedFail;
  final String? expectedErrorMessage;

  // Carry the source document's identity on every spliced step, so a failure
  // in a referenced section reports spans against the file they were written
  // in rather than the file being run.
  _StepsUnit taggedWith(String docPath, String hostPath) {
    if (docPath == hostPath) return this;
    return _StepsUnit(
      matched: matched,
      precededByDelimiter: precededByDelimiter,
      listItem: listItem,
      attached: attached,
      key: key,
      scopeStack: scopeStack,
      span: span,
      steps: [for (final step in steps) step._with(docPath: docPath)],
      tags: tags,
      expectedFail: expectedFail,
      expectedErrorMessage: expectedErrorMessage,
    );
  }
}

// Plan a single candidate paragraph (plus its attached tables/fences) in
// isolation. Emits ambiguity / error-fence diagnostics into `diagnostics`.
_Unit _planCandidate(Example ex, Doc doc, _PlanContext ctx, List<Diagnostic> diagnostics) {
  final lines = ctx.linesOf(doc);
  // A block whose whole text is a link to an oath section is a reference, not
  // content: it is never matched against step definitions, and never prose.
  final primary = ex.body.first;
  if (primary is TextBlock) {
    final reference = referenceOf(primary.text, doc.path);
    if (reference != null) {
      return _ReferenceUnit(reference, ex.precededByDelimiter, ex.scopeStack, ex.span, ex.tags);
    }
  }

  var hadAmbiguous = false;
  // Pass 1: plan each text-bearing block and collect steps per body index.
  final stepsByBlock = <int, List<PlannedStep>>{};
  for (var idx = 0; idx < ex.body.length; idx++) {
    final block = ex.body[idx];
    if (block is! TextBlock) continue;
    final (hits, ambiguities) = _planBlock(block.text, ctx);
    for (final collision in ambiguities) {
      diagnostics.add(
        ambiguousMatch(
          text: collapseSoftBreaks(block.text.substring(collision.matchStart, collision.matchEnd)),
          span: liftSpan(lines, block, collision.matchStart, collision.matchEnd),
          candidates: [
            for (final c in collision.candidates)
              Candidate(
                c.expression,
                c.stepDef.expressionSourceFile,
                c.stepDef.expressionSourceLine,
              ),
          ],
        ),
      );
      hadAmbiguous = true;
    }
    if (!hadAmbiguous && hits.isNotEmpty) {
      stepsByBlock[idx] = [
        for (final hit in hits)
          PlannedStep(
            text: collapseSoftBreaks(block.text.substring(hit.matchStart, hit.matchEnd)),
            matchSpan: liftSpan(lines, block, hit.matchStart, hit.matchEnd),
            paramSpans: [for (final (s, e) in hit.paramSpans) liftSpan(lines, block, s, e)],
            paramTexts: [
              for (final (s, e) in hit.paramSpans) collapseSoftBreaks(block.text.substring(s, e)),
            ],
            stepDef: hit.stepDef,
            args: hit.args,
            formats: hit.formats,
          ),
      ];
    }
  }

  // Header-bound table: a table whose every header cell is named (whole word,
  // case-sensitive) in the matched paragraph above it iterates row by row. The
  // matched step runs once per data row, receiving the row as a map keyed by
  // header cell, and each row becomes its own example.
  final bound = hadAmbiguous ? null : _detectHeaderBound(ex, stepsByBlock, lines);
  if (bound != null) {
    final (table, step, headerSpans) = bound;
    final headerBinding = HeaderBinding(
      matchSpan: step.matchSpan,
      paramSpans: headerSpans,
      headerCellSpans: table.header.cellSpans,
      stepDef: step.stepDef,
    );
    final header = table.header.cells;
    return _HeaderBoundUnit([
      for (final row in table.rows)
        PlannedExample(
          name: row.cells.join(' / '),
          key: row.cells.join(' / '),
          // Nest the rows under the binding paragraph as an extra scope.
          scopeStack: [...ex.scopeStack, step.text],
          span: row.span,
          // Every row carries its binding paragraph's tags.
          tags: ex.tags,
          steps: [
            step._with(
              matchSpan: row.span,
              args: [
                ...step.args,
                <String, String>{
                  for (var i = 0; i < header.length; i++)
                    header[i]: i < row.cells.length ? row.cells[i] : '',
                },
              ],
            ),
          ],
          headerBinding: headerBinding,
          rowChecks: [
            for (var i = 0; i < header.length; i++)
              RowCheck(
                column: header[i],
                value: i < row.cells.length ? row.cells[i] : '',
                span: i < row.cellSpans.length ? row.cellSpans[i] : row.span,
              ),
          ],
        ),
    ]);
  }

  // An `error` fence anywhere in this candidate marks it expected-to-fail and
  // is consumed here (never attached to a step as a doc string).
  Fence? errorFence;
  for (final b in ex.body) {
    if (b is Fence && b.info == 'error') {
      errorFence = b;
      break;
    }
  }

  // Pass 2 + 3: rebuild the final step list, attaching the table/fence that
  // immediately follows a step-bearing block to that block's last step.
  final finalSteps = <PlannedStep>[];
  for (var idx = 0; idx < ex.body.length; idx++) {
    final stepsAtIdx = stepsByBlock[idx];
    if (stepsAtIdx == null) continue;
    final next = idx + 1 < ex.body.length ? ex.body[idx + 1] : null;
    for (var s = 0; s < stepsAtIdx.length; s++) {
      final step = stepsAtIdx[s];
      if (s != stepsAtIdx.length - 1) {
        finalSteps.add(step);
      } else if (next is Table) {
        finalSteps.add(step._with(dataTable: next));
      } else if (next is Fence && next.info != 'error') {
        finalSteps.add(
          step._with(
            docString: DocString(content: next.body, contentType: next.info, span: next.bodySpan),
          ),
        );
      } else if (next is Image) {
        final mediaType = mediaTypeOf(next.target);
        finalSteps.add(
          step._with(
            image: PlannedImage(
              target: next.target,
              path:
                  isRelativeFile(next.target)
                      ? joinPosix(dirnamePosix(doc.path), next.target)
                      : null,
              mediaType: mediaType,
              alt: next.alt,
              title: next.title,
              span: next.targetSpan,
              comparator:
                  mediaType == null ? null : findComparator(ctx.registry.comparators, mediaType),
            ),
          ),
        );
      } else {
        finalSteps.add(step);
      }
    }
  }

  final runnableSteps = hadAmbiguous ? const <PlannedStep>[] : finalSteps;
  // An `error` fence with no runnable step to produce the failure is an author
  // mistake, not silent Markdown — flag it.
  if (errorFence != null && runnableSteps.isEmpty) {
    diagnostics.add(errorFenceWithoutStep(span: errorFence.span));
  }
  final expectedMessage = errorFence?.body.trim() ?? '';
  return _StepsUnit(
    matched: runnableSteps.isNotEmpty,
    precededByDelimiter: ex.precededByDelimiter,
    listItem: ex.body.first is ListItem,
    attached: ex.body.length > 1,
    key: deriveExampleKey(ex.body),
    scopeStack: ex.scopeStack,
    span: ex.span,
    steps: runnableSteps,
    tags: ex.tags,
    expectedFail: errorFence != null,
    expectedErrorMessage: expectedMessage.isEmpty ? null : expectedMessage,
  );
}

// Find the first table in this example whose every header cell appears as a
// whole word (case-sensitive) in the step-bearing block immediately above it.
// Returns that table together with the step it binds to (the block's last
// matched step).
(Table, PlannedStep, List<Span>)? _detectHeaderBound(
  Example ex,
  Map<int, List<PlannedStep>> stepsByBlock,
  LineIndex lines,
) {
  for (var idx = 1; idx < ex.body.length; idx++) {
    final here = ex.body[idx];
    if (here is! Table) continue;
    final above = ex.body[idx - 1];
    if (above is! TextBlock) continue;
    final steps = stepsByBlock[idx - 1];
    if (steps == null || steps.isEmpty) continue;
    final cells = here.header.cells;
    final offsets = [for (final cell in cells) _wordOffset(above.text, cell)];
    if (offsets.any((o) => o < 0)) continue;
    return (
      here,
      steps.last,
      [
        for (var i = 0; i < cells.length; i++)
          liftSpan(lines, above, offsets[i], offsets[i] + cells[i].length),
      ],
    );
  }
  return null;
}

final _regexpSyntax = RegExp(r'[.*+?^${}()|[\]\\]');

// Offset of `word` in `haystack` as a whole word (case-sensitive), or -1.
int _wordOffset(String haystack, String word) {
  final escaped = word.replaceAllMapped(_regexpSyntax, (m) => '\\${m.group(0)}');
  final m = RegExp(
    '(?<![\\p{L}\\p{N}_])$escaped(?![\\p{L}\\p{N}_])',
    unicode: true,
  ).firstMatch(haystack);
  return m?.start ?? -1;
}

(List<Hit>, List<AmbiguityCollision>) _planBlock(String text, _PlanContext ctx) {
  final allSteps = <Hit>[];
  final allAmbiguities = <AmbiguityCollision>[];
  for (final sentence in splitSentences(text)) {
    final hits = [
      for (final h in findHits(sentence.text, ctx.registry, ctx.stepIndex))
        h.mapped((x) => blockOffset(sentence, x)),
    ];
    final resolved = resolveHits(hits);
    if (resolved.isAmbiguous) {
      allAmbiguities.addAll(resolved.collisions);
    } else {
      allSteps.addAll(resolved.steps);
    }
    // No keyword-led "missing step" detection — by design.
  }
  return (allSteps, allAmbiguities);
}

final _whitespaceRun = RegExp(r'\s+');

/// An example's identity: its whole first paragraph, hard line breaks
/// collapsed to single spaces, one trailing `.`, `!` or `?` stripped.
String deriveExampleKey(List<Block> body) {
  for (final b in body) {
    if (b is TextBlock) {
      return b.text.replaceAll(_whitespaceRun, ' ').trim().replaceFirst(_trailingTerminator, '');
    }
  }
  return '';
}

/// Lift a range of a block's text to a source span.
Span liftSpan(LineIndex lines, Block block, int blockStart, int blockEnd) {
  if (block is! TextBlock) return block.span;
  return spanAt(
    lines,
    _liftSegmentOffset(block.segmentMap, blockStart),
    _liftSegmentOffset(block.segmentMap, blockEnd),
  );
}

int _liftSegmentOffset(List<SegmentOffset> segmentMap, int textOffset) {
  var best = segmentMap.first;
  for (final entry in segmentMap) {
    if (entry.textOffset <= textOffset) best = entry;
  }
  return best.sourceOffset + (textOffset - best.textOffset);
}
