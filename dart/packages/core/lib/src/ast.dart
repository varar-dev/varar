import 'span.dart';

/// Maps a block-text offset to its source offset. Block text is the raw source
/// minus BLOCK markers only (list bullets, blockquote `>` prefixes).
final class SegmentOffset {
  const SegmentOffset({required this.textOffset, required this.sourceOffset});
  final int textOffset;
  final int sourceOffset;

  Map<String, Object?> toJson() => {'textOffset': textOffset, 'sourceOffset': sourceOffset};
}

sealed class Block {
  const Block(this.span);
  final Span span;
  String get kind;
  Map<String, Object?> toJson();
}

/// A block that carries prose: a paragraph, a list item or a blockquote. These
/// are the candidate examples.
sealed class TextBlock extends Block {
  const TextBlock(super.span, this.text, this.segmentMap);
  final String text;
  final List<SegmentOffset> segmentMap;
}

final class Heading extends Block {
  const Heading({required this.level, required this.text, required Span span}) : super(span);
  final int level;
  final String text;
  @override
  String get kind => 'heading';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'level': level,
    'text': text,
    'span': span.toJson(),
  };
}

final class Paragraph extends TextBlock {
  const Paragraph({
    required String text,
    required Span span,
    required List<SegmentOffset> segmentMap,
  }) : super(span, text, segmentMap);
  @override
  String get kind => 'paragraph';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'text': text,
    'span': span.toJson(),
    'segmentMap': [for (final s in segmentMap) s.toJson()],
  };
}

final class ListItem extends TextBlock {
  const ListItem({
    required String text,
    required Span span,
    required List<SegmentOffset> segmentMap,
    required this.ordered,
    required this.markerSpan,
  }) : super(span, text, segmentMap);
  final bool ordered;
  final Span markerSpan;
  @override
  String get kind => 'list_item';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'text': text,
    'span': span.toJson(),
    'segmentMap': [for (final s in segmentMap) s.toJson()],
    'ordered': ordered,
    'markerSpan': markerSpan.toJson(),
  };
}

final class Blockquote extends TextBlock {
  const Blockquote({
    required String text,
    required Span span,
    required List<SegmentOffset> segmentMap,
  }) : super(span, text, segmentMap);
  @override
  String get kind => 'blockquote';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'text': text,
    'span': span.toJson(),
    'segmentMap': [for (final s in segmentMap) s.toJson()],
  };
}

final class Row {
  const Row({required this.cells, required this.cellSpans, required this.span});
  final List<String> cells;
  final List<Span> cellSpans;
  final Span span;

  Map<String, Object?> toJson() => {
    'cells': cells,
    'cellSpans': [for (final s in cellSpans) s.toJson()],
    'span': span.toJson(),
  };
}

final class Table extends Block {
  const Table({required Span span, required this.header, required this.rows}) : super(span);
  final Row header;
  final List<Row> rows;
  @override
  String get kind => 'table';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'span': span.toJson(),
    'header': header.toJson(),
    'rows': [for (final r in rows) r.toJson()],
  };
}

final class Fence extends Block {
  const Fence({required Span span, required this.info, required this.body, required this.bodySpan})
    : super(span);
  final String info;
  final String body;
  final Span bodySpan;
  @override
  String get kind => 'fence';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'span': span.toJson(),
    'info': info,
    'body': body,
    'bodySpan': bodySpan.toJson(),
  };
}

/// A paragraph that is nothing but one image (ADR 0023): the slot of the step
/// before it. [target] is the destination as written, without `<…>`;
/// [targetSpan] is where it sits in the source.
final class Image extends Block {
  const Image({
    required Span span,
    required this.alt,
    required this.target,
    required this.targetSpan,
    this.title,
  }) : super(span);
  final String alt;
  final String target;
  final Span targetSpan;
  final String? title;
  @override
  String get kind => 'image';
  @override
  Map<String, Object?> toJson() => {
    'kind': kind,
    'span': span.toJson(),
    'alt': alt,
    'target': target,
    'targetSpan': targetSpan.toJson(),
    if (title != null) 'title': title,
  };
}

final class ThematicBreak extends Block {
  const ThematicBreak({required Span span}) : super(span);
  @override
  String get kind => 'thematic_break';
  @override
  Map<String, Object?> toJson() => {'kind': kind, 'span': span.toJson()};
}

/// An HTML comment block (ADR 0020): a line that starts with `<!--` (after up
/// to three spaces) opens it, and the line holding `-->` ends it, as in
/// CommonMark. It is not prose, not a delimiter, and never part of a
/// neighbouring paragraph. [text] is what sits between `<!--` and `-->`.
final class Comment extends Block {
  const Comment({required this.text, required Span span}) : super(span);
  final String text;
  @override
  String get kind => 'comment';
  @override
  Map<String, Object?> toJson() => {'kind': kind, 'text': text, 'span': span.toJson()};
}

/// What a tag comment tags (ADR 0020).
enum TagTarget {
  /// It sits above the oath's first heading, so every example carries it.
  oath,

  /// The heading after it, with its subsections.
  section,

  /// The candidate after it.
  example,

  /// Anything else followed it, or nothing did.
  nothing,
}

/// A comment whose whole content is `@name` tokens (ADR 0020), and what the
/// block after it made it tag. [example] is the index in `Doc.examples` of the
/// candidate it tags, set only when [target] is [TagTarget.example].
final class TagComment {
  const TagComment({required this.tags, required this.span, required this.target, this.example});
  final List<String> tags;
  final Span span;
  final TagTarget target;
  final int? example;

  Map<String, Object?> toJson() => {
    'tags': tags,
    'span': span.toJson(),
    'target': target.name,
    if (example != null) 'example': example,
  };
}

/// A candidate example: a text block plus any tables/fences that trail it.
final class Example {
  const Example({
    required this.scopeStack,
    required this.span,
    required this.body,
    required this.precededByDelimiter,
    required this.tags,
  });

  /// The chain of heading texts above this block, outer→inner.
  final List<String> scopeStack;
  final Span span;

  /// Always non-empty. The first entry is the candidate's text block.
  final List<Block> body;

  /// True when a heading or thematic break sits between this candidate and
  /// the previous one (also true for the first candidate). See ADR 0012.
  final bool precededByDelimiter;

  /// The tags this candidate carries (ADR 0020): its own tag comment's, its
  /// enclosing sections', and the oath's — sorted, de-duplicated.
  final List<String> tags;

  Example withTags(List<String> tags) => Example(
    scopeStack: scopeStack,
    span: span,
    body: body,
    precededByDelimiter: precededByDelimiter,
    tags: tags,
  );

  Map<String, Object?> toJson() => {
    'scopeStack': scopeStack,
    'span': span.toJson(),
    'body': [for (final b in body) b.toJson()],
    'precededByDelimiter': precededByDelimiter,
    'tags': tags,
  };
}

final class Doc {
  const Doc({
    required this.path,
    required this.source,
    required this.examples,
    required this.orphanAttachments,
    required this.headings,
    required this.tagComments,
  });
  final String path;
  final String source;
  final List<Example> examples;

  /// Tables, fences and images that attach to no candidate.
  final List<Block> orphanAttachments;

  /// Every heading in the document, in order (ADR 0016).
  final List<Heading> headings;

  /// Every tag comment, in order, with what it tags (ADR 0020).
  final List<TagComment> tagComments;
}
