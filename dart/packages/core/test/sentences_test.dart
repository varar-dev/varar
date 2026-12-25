import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

List<String> textsOf(String text) => [for (final s in splitSentences(text)) s.text];

void main() {
  test('splits a paragraph on periods, question marks, exclamation marks', () {
    expect(textsOf('First sentence. Second one? Third one!'), [
      'First sentence.',
      'Second one?',
      'Third one!',
    ]);
  });

  test('keeps offsets relative to the input text', () {
    final result = splitSentences('Alpha. Beta.');
    expect(
      [for (final s in result) (s.text, s.startOffset, s.endOffset)],
      [('Alpha.', 0, 6), ('Beta.', 7, 12)],
    );
    expect(result[0].offsets, [(textOffset: 0, blockOffset: 0)]);
    expect(result[1].offsets, [(textOffset: 0, blockOffset: 7)]);
  });

  test('does not split on terminators inside a double-quoted string', () {
    expect(textsOf('Alpha "with . and ? inside" beta. Gamma.'), [
      'Alpha "with . and ? inside" beta.',
      'Gamma.',
    ]);
  });

  test('a soft line break is a space, not a boundary', () {
    expect(textsOf("Anne's second agent\njoins with the agent link."), [
      "Anne's second agent joins with the agent link.",
    ]);
  });

  test('the spaces around a soft line break collapse with it', () {
    expect(textsOf('A list item that\n   wraps here'), ['A list item that wraps here']);
  });

  test('maps sentence offsets past a soft line break back to the block text', () {
    const text = 'Alpha beta\n  gamma.';
    final sentence = splitSentences(text).single;
    expect(sentence.text, 'Alpha beta gamma.');
    final gamma = sentence.text.indexOf('gamma');
    expect(text.substring(blockOffset(sentence, gamma), blockOffset(sentence, gamma + 5)), 'gamma');
    // The space a line break became maps to where the line break starts.
    expect(blockOffset(sentence, sentence.text.indexOf(' gamma')), text.indexOf('\n'));
    expect(sentence.endOffset, text.length);
  });

  test('a line ending in two spaces is a hard break, and a boundary', () {
    expect(textsOf('Given I greet "world"  \nThen the greeting is "Hello, world!"'), [
      'Given I greet "world"',
      'Then the greeting is "Hello, world!"',
    ]);
  });

  test('a line ending in a backslash is a hard break; the backslash is not text', () {
    const text = 'First line\\\nSecond line';
    final result = splitSentences(text);
    expect([for (final s in result) s.text], ['First line', 'Second line']);
    expect(result[1].startOffset, text.indexOf('Second'));
  });

  test('splits between terminators outside quoted strings, ignoring those inside', () {
    expect(textsOf('Alpha "with ! inside". Beta "and ? inside"!'), [
      'Alpha "with ! inside".',
      'Beta "and ? inside"!',
    ]);
  });
}
