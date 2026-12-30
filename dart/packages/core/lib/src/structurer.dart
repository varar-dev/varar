import 'ast.dart';
import 'span.dart';

// A tag name (ADR 0020): lower-case letters, digits and hyphens, not starting
// with a hyphen. The same rule names a group.
final _tagToken = RegExp(r'^@([a-z0-9][a-z0-9-]*)$');
final _whitespace = RegExp(r'\s+');

/// The tags of a comment whose WHOLE content is `@name` tokens separated by
/// whitespace, or null for any other comment — which is simply ignored.
List<String>? tagsOf(String commentText) {
  final trimmed = commentText.trim();
  if (trimmed.isEmpty) return null;
  final tags = <String>[];
  for (final token in trimmed.split(_whitespace)) {
    final m = _tagToken.firstMatch(token);
    if (m == null) return null;
    tags.add(m.group(1)!);
  }
  return List.unmodifiable(tags);
}

/// Sorted, de-duplicated union of tag lists.
List<String> _union(Iterable<List<String>> lists) =>
    List.unmodifiable({for (final l in lists) ...l}.toList()..sort());

/// Every paragraph / list item / blockquote becomes a candidate example.
/// Headings are scope markers. Tables, fences and images immediately following a
/// candidate (no intervening heading or thematic break) attach to its body;
/// otherwise they are orphans.
///
/// Pure syntax — it does NOT decide where one example ends and the next
/// begins; each candidate records `precededByDelimiter` and the planner groups
/// them (ADR 0012, ADR 0022).
///
/// A tag comment (ADR 0020) tags what the block after it opens: the oath above
/// the first heading, a section before a heading, a candidate before a text
/// block, and nothing before anything else.
Doc structure(String path, String source, List<Block> blocks, [LineIndex? lineStarts]) {
  final starts = lineStarts ?? lineIndex(source);
  final examples = <Example>[];
  final orphanAttachments = <Block>[];
  final headings = <Heading>[];
  final scopeStack = <(int, String, List<String>)>[];
  final tagComments = <TagComment>[];
  // Tags on the whole oath: a tag comment above its first heading.
  var oathTags = const <String>[];
  // A tag comment waiting for the block after it to say what it tags.
  (List<String>, Span)? pending;
  List<String> settle(TagTarget target, [int? example]) {
    final p = pending;
    if (p == null) return const [];
    pending = null;
    tagComments.add(TagComment(tags: p.$1, span: p.$2, target: target, example: example));
    return p.$1;
  }

  var attachmentOpen = false;
  // Starts true so the first candidate counts as delimiter-preceded.
  var delimiterPending = true;

  for (final block in blocks) {
    switch (block) {
      case Comment():
        // Not prose, not a delimiter: it leaves the open example and any
        // attachment window as they were. Only a tag comment means anything.
        if (pending != null) settle(TagTarget.nothing);
        final tags = tagsOf(block.text);
        if (tags != null) pending = (tags, block.span);
      case Heading():
        var sectionTags = const <String>[];
        if (pending != null) {
          if (headings.isEmpty) {
            oathTags = _union([oathTags, settle(TagTarget.oath)]);
          } else {
            sectionTags = settle(TagTarget.section);
          }
        }
        headings.add(block);
        // Pop deeper-or-equal-level entries before pushing the new heading.
        while (scopeStack.isNotEmpty && scopeStack.last.$1 >= block.level) {
          scopeStack.removeLast();
        }
        scopeStack.add((block.level, block.text, sectionTags));
        attachmentOpen = false;
        delimiterPending = true;
      case TextBlock():
        final own = settle(TagTarget.example, examples.length);
        examples.add(
          Example(
            scopeStack: [for (final s in scopeStack) s.$2],
            span: block.span,
            body: [block],
            precededByDelimiter: delimiterPending,
            tags: _union([oathTags, for (final s in scopeStack) s.$3, own]),
          ),
        );
        attachmentOpen = true;
        delimiterPending = false;
      case Table() || Fence() || Image():
        // A tag comment followed by a table, a fence or an image tags nothing.
        settle(TagTarget.nothing);
        if (attachmentOpen && examples.isNotEmpty) {
          final prev = examples.last;
          examples[examples.length - 1] = Example(
            scopeStack: prev.scopeStack,
            span: spanAt(starts, prev.span.startOffset, block.span.endOffset),
            body: [...prev.body, block],
            precededByDelimiter: prev.precededByDelimiter,
            tags: prev.tags,
          );
        } else {
          orphanAttachments.add(block);
        }
      case ThematicBreak():
        settle(TagTarget.nothing);
        attachmentOpen = false;
        delimiterPending = true;
    }
  }

  settle(TagTarget.nothing);
  // A tag comment above the first heading tags the whole oath, including the
  // candidates already seen above it.
  final tagged =
      oathTags.isEmpty
          ? examples
          : [
            for (final ex in examples) ex.withTags(_union([ex.tags, oathTags])),
          ];
  return Doc(
    path: path,
    source: source,
    examples: tagged,
    orphanAttachments: orphanAttachments,
    headings: headings,
    tagComments: tagComments,
  );
}
