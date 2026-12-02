import 'expression.dart';

/// What the matcher needs from a step expression, derived once when the step
/// is registered rather than once per sentence it is tried against.
final class StepScan {
  const StepScan(this.regexp, this.keywords);

  /// The expression's regexp without its `^…$` anchors, so it finds the
  /// expression anywhere in a sentence.
  final RegExp regexp;

  /// Words every sentence matching this expression must contain as whole
  /// words. Empty when the expression guarantees none.
  final List<String> keywords;
}

/// Which steps can possibly match a sentence, answered from the words in it.
/// An optimisation and nothing else: the candidates it returns are a superset
/// of the steps that match, in registration order.
final class StepIndex {
  const StepIndex(this.byKeyword, this.unindexed);
  final Map<String, List<int>> byKeyword;
  final List<int> unindexed;
}

final _word = RegExp(r'[\p{L}\p{N}_]+', unicode: true);

StepScan stepScan(CompiledExpression compiled) {
  var source = compiled.regexp.pattern;
  if (source.startsWith('^')) source = source.substring(1);
  if (source.endsWith(r'$')) source = source.substring(0, source.length - 1);
  return StepScan(RegExp(source), _keywordsOf(compiled));
}

// The words of an expression's literal text that any matching sentence must
// contain as whole words. Only top-level text counts (an optional may be
// absent, an alternation is one of several), and only a word with literal text
// on both sides: a word at either end of a literal run touches a parameter, a
// group, or the edge of the match, and can be glued to more word characters.
List<String> _keywordsOf(CompiledExpression compiled) {
  final keywords = <String>{};
  var run = '';
  void flush() {
    for (final m in _word.allMatches(run)) {
      if (m.start == 0 || m.end == run.length) continue;
      // A lone surrogate next to the word could pair up with whatever a
      // parameter matches beside it and become part of the word.
      if (_isSurrogate(run.codeUnitAt(m.start - 1)) || _isSurrogate(run.codeUnitAt(m.end))) {
        continue;
      }
      keywords.add(m.group(0)!);
    }
    run = '';
  }

  for (final node in compiled.ast.nodes ?? const <Node>[]) {
    if (node.type == NodeType.text) {
      run += node.text();
    } else {
      flush();
    }
  }
  flush();
  return keywords.toList();
}

bool _isSurrogate(int codeUnit) => codeUnit >= 0xd800 && codeUnit <= 0xdfff;

StepIndex createStepIndex(List<StepScan> scans) {
  final frequency = <String, int>{};
  for (final scan in scans) {
    for (final keyword in scan.keywords) {
      frequency[keyword] = (frequency[keyword] ?? 0) + 1;
    }
  }
  final byKeyword = <String, List<int>>{};
  final unindexed = <int>[];
  for (var position = 0; position < scans.length; position++) {
    // File the step under its rarest keyword (the first of them on a tie).
    String? rarest;
    for (final keyword in scans[position].keywords) {
      if (rarest == null || (frequency[keyword] ?? 0) < (frequency[rarest] ?? 0)) {
        rarest = keyword;
      }
    }
    if (rarest == null) {
      unindexed.add(position);
    } else {
      (byKeyword[rarest] ??= []).add(position);
    }
  }
  return StepIndex(byKeyword, unindexed);
}

/// Positions of the steps worth trying against `sentence`, in registration
/// order — the order the matcher reports hits in.
List<int> candidateSteps(StepIndex index, List<StepScan> scans, String sentence) {
  final words = {for (final m in _word.allMatches(sentence)) m.group(0)!};
  final candidates = [...index.unindexed];
  for (final word in words) {
    for (final position in index.byKeyword[word] ?? const <int>[]) {
      // Filed under one keyword, but a match needs all of them.
      if (scans[position].keywords.every(words.contains)) candidates.add(position);
    }
  }
  return candidates..sort();
}
