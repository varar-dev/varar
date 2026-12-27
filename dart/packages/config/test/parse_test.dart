import 'package:test/test.dart';
import 'package:varar_config/varar_config.dart';
import 'package:varar_core/varar_core.dart' show DiagnosticLevel, DiagnosticLevels;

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

  test('diagnostics: a level per configurable code; an unknown code or level throws', () {
    DiagnosticLevels read(String diagnostics) =>
        parseConfig('{ "diagnostics": $diagnostics }', 'varar.config.json').diagnostics;
    Matcher failsWith(String message) =>
        throwsA(isA<ConfigError>().having((e) => e.message, 'message', message));

    expect(read('{ "example-without-sensor": "error" }'), {
      'example-without-sensor': DiagnosticLevel.error,
    });
    expect(read('{}'), isEmpty);
    expect(read('null'), isEmpty);
    expect(
      () => read('{ "example-without-sensors": "error" }'),
      failsWith(
        'varar.config.json: unknown key "diagnostics.example-without-sensors" '
        '(known: example-without-sensor)',
      ),
    );
    expect(
      () => read('{ "example-without-sensor": "strict" }'),
      failsWith(
        'varar.config.json: "diagnostics.example-without-sensor" must be one of off, warn, error',
      ),
    );
    expect(
      () => read('["example-without-sensor"]'),
      failsWith('varar.config.json: "diagnostics" must be an object'),
    );
  });
}
