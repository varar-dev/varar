import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

// ADR 0020 §4: HTML comment blocks and tag comments.
void main() {
  test('a comment whose whole content is @name tokens is a tag comment', () {
    expect(tagsOf(' @browser  @smoke '), ['browser', 'smoke']);
    expect(tagsOf('@a-1'), ['a-1']);
  });

  test('any other comment is not', () {
    expect(tagsOf(''), isNull);
    expect(tagsOf('@browser and more'), isNull);
    expect(tagsOf('@Browser'), isNull);
    expect(tagsOf('@-x'), isNull);
    expect(tagsOf('a note'), isNull);
  });

  test('a comment is its own block: it interrupts a paragraph and leaves the key', () {
    final doc = parse('x.md', '# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n');
    expect(doc.examples, hasLength(1));
    expect(doc.examples[0].tags, ['a']);
    final body = doc.examples[0].body[0];
    expect(body is TextBlock ? body.text : '', 'I add 1.\nI add 2.');
  });

  test('a multi-line comment ends on the line holding -->', () {
    final doc = parse('x.md', '<!--\n@a\n@b\n-->\nText.\n');
    expect(doc.tagComments, hasLength(1));
    expect(doc.tagComments[0].tags, ['a', 'b']);
    expect(doc.examples[0].tags, ['a', 'b']);
  });

  test('text after --> on its line makes the comment more than tags', () {
    final doc = parse('x.md', '<!-- @a --> trailing\n\nText.\n');
    expect(doc.tagComments, isEmpty);
  });

  test('a tag comment above the first heading tags candidates above and below it', () {
    final doc = parse('x.md', 'Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n');
    expect(doc.tagComments[0].target, TagTarget.oath);
    expect(
      [for (final e in doc.examples) e.tags],
      [
        ['all'],
        ['all'],
        ['all'],
      ],
    );
  });

  test('a section tag ends where a heading of the same level starts', () {
    final doc = parse('x.md', '# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n');
    expect(
      [for (final e in doc.examples) e.tags],
      [
        ['s'],
        <String>[],
      ],
    );
  });
}
