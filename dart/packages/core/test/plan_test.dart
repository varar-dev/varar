import 'package:test/test.dart';
import 'package:varar_core/varar_core.dart';

void main() {
  List<Diagnostic> diagnosticsOf(String source) =>
      plan(parse('p.md', source), createRegistry(), emptyWorkspace()).diagnostics;

  test('an oath that plans no example is reported once, at its first heading (#220)', () {
    final diagnostic =
        diagnosticsOf('Opening prose.\n\n# Prose\n\nI have 5 cukes in my belly.').single;
    expect(diagnostic.code, 'oath-without-examples');
    expect(diagnostic.severity, Severity.error);
    expect(
      (diagnostic.span.startLine, diagnostic.span.startCol, diagnostic.span.endLine),
      (3, 1, 3),
    );
  });

  test('an oath with no heading is reported at its first paragraph, an empty one at its start', () {
    List<(String, int, int)> at(String source) => [
      for (final d in diagnosticsOf(source)) (d.code, d.span.startLine, d.span.endOffset),
    ];
    expect(at('\nJust prose.'), [('oath-without-examples', 2, 12)]);
    expect(at(''), [('oath-without-examples', 1, 0)]);
  });
}
