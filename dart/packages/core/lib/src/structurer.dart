import 'ast.dart';
import 'span.dart';

/// Every paragraph / list item / blockquote becomes a candidate example.
/// Headings are scope markers. Tables and fences immediately following a
/// candidate (no intervening heading or thematic break) attach to its body;
/// otherwise they are orphans.
///
/// Pure syntax — it does NOT decide where one example ends and the next
/// begins; each candidate records `precededByDelimiter` and the planner groups
/// them (ADR 0012).
Doc structure(String path, String source, List<Block> blocks, [LineIndex? lineStarts]) {
  final starts = lineStarts ?? lineIndex(source);
  final examples = <Example>[];
  final orphanAttachments = <Block>[];
  final headings = <Heading>[];
  final scopeStack = <(int, String)>[];
  var attachmentOpen = false;
  // Starts true so the first candidate counts as delimiter-preceded.
  var delimiterPending = true;

  for (final block in blocks) {
    switch (block) {
      case Heading():
        headings.add(block);
        // Pop deeper-or-equal-level entries before pushing the new heading.
        while (scopeStack.isNotEmpty && scopeStack.last.$1 >= block.level) {
          scopeStack.removeLast();
        }
        scopeStack.add((block.level, block.text));
        attachmentOpen = false;
        delimiterPending = true;
      case TextBlock():
        examples.add(
          Example(
            scopeStack: [for (final s in scopeStack) s.$2],
            span: block.span,
            body: [block],
            precededByDelimiter: delimiterPending,
          ),
        );
        attachmentOpen = true;
        delimiterPending = false;
      case Table() || Fence():
        if (attachmentOpen && examples.isNotEmpty) {
          final prev = examples.last;
          examples[examples.length - 1] = Example(
            scopeStack: prev.scopeStack,
            span: spanAt(starts, prev.span.startOffset, block.span.endOffset),
            body: [...prev.body, block],
            precededByDelimiter: prev.precededByDelimiter,
          );
        } else {
          orphanAttachments.add(block);
        }
      case ThematicBreak():
        attachmentOpen = false;
        delimiterPending = true;
    }
  }

  return Doc(
    path: path,
    source: source,
    examples: examples,
    orphanAttachments: orphanAttachments,
    headings: headings,
  );
}
