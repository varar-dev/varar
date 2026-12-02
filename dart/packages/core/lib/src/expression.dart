import 'package:cucumber_expressions/cucumber_expressions.dart';
// The library keeps its expression AST and the non-heuristic constructor in
// `src/`. Both are needed (parameter-type names and literal runs are read from
// the AST, never re-parsed from the `{...}` text), and the dependency is pinned
// to an exact version, so the import is deliberate. See ADR 0018.
// ignore: implementation_imports
import 'package:cucumber_expressions/src/ast.dart' show Node, NodeType;
// ignore: implementation_imports
import 'package:cucumber_expressions/src/cucumber_expression.dart' show createCucumberExpression;
// ignore: implementation_imports
import 'package:cucumber_expressions/src/cucumber_expression_parser.dart'
    show CucumberExpressionParser;

export 'package:cucumber_expressions/src/ast.dart' show Node, NodeType;

/// A compiled cucumber expression: the library's own matcher, plus the two
/// things it does not expose in Dart — the AST, and where each parameter sits
/// in a match.
final class CompiledExpression {
  CompiledExpression._(this.source, this._expression, this.ast, this._spanRegexp);

  factory CompiledExpression(String source, ParameterTypeRegistry parameterTypes) {
    final expression = createCucumberExpression(source, parameterTypes);
    final ast = CucumberExpressionParser().parse(source);
    return CompiledExpression._(source, expression, ast, _instrument(expression.regexp.pattern));
  }

  final String source;
  final CucumberExpression _expression;
  final Node ast;
  final RegExp _spanRegexp;

  /// The anchored regexp the library generated.
  RegExp get regexp => _expression.regexp;

  /// The arguments of a whole-string match, or null.
  List<Argument<Object?>>? match(String text) => _expression.match(text);

  /// Parameter-type names in source order, read from the AST (authoritative: a
  /// naive `{...}` scan miscounts on escaped braces).
  List<String> get parameterTypeNames {
    final names = <String>[];
    void visit(Node node) {
      if (node.type == NodeType.parameter) {
        names.add(node.text());
        return;
      }
      (node.nodes ?? const <Node>[]).forEach(visit);
    }

    visit(ast);
    return names;
  }

  /// The `(start, end)` of each parameter's whole matched notation within
  /// [text], which must match the whole expression.
  ///
  /// Dart's `RegExpMatch` reports where a match starts but not where its groups
  /// do, so the library's `Group` has no offsets below the root. The regexp
  /// used here is the library's own with every stretch between two parameters
  /// wrapped in a group of its own: the match is then a run of adjacent groups,
  /// and each one starts where the lengths before it add up to.
  List<(int, int)> paramSpans(String text) {
    final m = _spanRegexp.firstMatch(text);
    if (m == null) return const [];
    final spans = <(int, int)>[];
    var offset = 0;
    for (var k = 0; ; k++) {
      offset += m.namedGroup('vararRun$k')?.length ?? 0;
      if (!m.groupNames.contains('vararParam$k')) break;
      final length = m.namedGroup('vararParam$k')?.length ?? 0;
      spans.add((offset, offset + length));
      offset += length;
    }
    return spans;
  }
}

// Rewrite `^a(p1)b(p2)c$` as `^(?<r0>a)(?<p0>p1)(?<r1>b)(?<p1>p2)(?<r2>c)$`.
// Pure regexp-source surgery: it knows nothing about the expression grammar,
// only that the library emits one top-level capturing group per parameter and
// non-capturing groups for everything else.
RegExp _instrument(String pattern) {
  var body = pattern;
  if (body.startsWith('^')) body = body.substring(1);
  if (body.endsWith(r'$')) body = body.substring(0, body.length - 1);
  final out = StringBuffer('^');
  var cursor = 0;
  var k = 0;
  for (final (start, end) in _topLevelCapturingGroups(body)) {
    out
      ..write('(?<vararRun$k>${body.substring(cursor, start)})')
      ..write('(?<vararParam$k>${body.substring(start + 1, end)}');
    cursor = end;
    k++;
  }
  out.write('(?<vararRun$k>${body.substring(cursor)})\$');
  return RegExp(out.toString());
}

// The `(start, end)` of each capturing group at nesting depth zero, `end`
// exclusive (just past the closing parenthesis).
List<(int, int)> _topLevelCapturingGroups(String source) {
  final groups = <(int, int)>[];
  final stack = <(int, bool)>[];
  var escaping = false;
  var charClass = false;
  for (var i = 0; i < source.length; i++) {
    final c = source[i];
    if (c == '[' && !escaping) {
      charClass = true;
    } else if (c == ']' && !escaping) {
      charClass = false;
    } else if (c == '(' && !escaping && !charClass) {
      stack.add((i, !_isNonCapturing(source, i)));
    } else if (c == ')' && !escaping && !charClass) {
      final (start, capturing) = stack.removeLast();
      if (stack.isEmpty && capturing) groups.add((start, i + 1));
    }
    escaping = c == r'\' && !escaping;
  }
  return groups;
}

bool _isNonCapturing(String source, int i) {
  if (i + 1 >= source.length || source[i + 1] != '?') return false;
  if (i + 2 >= source.length || source[i + 2] != '<') return true;
  return i + 3 < source.length && (source[i + 3] == '=' || source[i + 3] == '!');
}
