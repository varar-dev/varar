import 'ast.dart';
import 'scanner.dart';
import 'span.dart';
import 'structurer.dart';

/// Markdown → the immutable AST.
Doc parse(String path, String source) {
  final lineStarts = lineIndex(source);
  return structure(path, source, scan(source, lineStarts), lineStarts);
}
