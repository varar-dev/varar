import 'package:test/test.dart';
import 'package:varar_config/varar_config.dart';

// parseConfig is the pure half: it takes text, and `source` only labels errors.
void main() {
  test('parses config text without touching the filesystem', () {
    final config = parseConfig(
      '{"docs": {"include": ["varar/**/*.md"], "exclude": []}, "steps": ["test/varar/*.steps.dart"]}',
      '<memory>',
    );
    expect(config.docsInclude, ['varar/**/*.md']);
    expect(config.docsExclude, isEmpty);
    expect(config.steps, ['test/varar/*.steps.dart']);
    expect(config.snippets, isEmpty);
  });

  test('labels every error with the source it was given', () {
    for (final text in ['{', '[]', '{"oaths": []}', '{"docs": []}', '{"steps": "x"}']) {
      expect(
        () => parseConfig(text, 'buffer://config'),
        throwsA(
          isA<ConfigError>().having((e) => e.message, 'message', startsWith('buffer://config: ')),
        ),
        reason: text,
      );
    }
  });

  test('names the unknown key', () {
    expect(
      () => parseConfig('{"docs": {"includes": []}}', 'c'),
      throwsA(
        isA<ConfigError>().having(
          (e) => e.message,
          'message',
          contains('unknown key "docs.includes"'),
        ),
      ),
    );
  });
}
