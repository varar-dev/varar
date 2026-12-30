// Registry / plan / trace conformance gates — the three stages the core's own
// tests cannot reach, because the step fixtures are written against the author
// API. For every bundle in the shared corpus, load its Dart fixture, build the
// registry, and compare each artifact with the committed golden BY CONTENT.
//
// The fixtures live beside every other language's in
// conformance/bundles/<n>/<stem>.steps.dart; `test/bundles` is a symlink to
// that directory, so they are imported like any other library.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:varar/registry.dart';
import 'package:varar/varar.dart';
import 'package:varar_core/varar_core.dart';

import 'bundles/01-roman-numerals/numerals.steps.dart' as b01;
import 'bundles/02-context-isolation/counter.steps.dart' as b02;
import 'bundles/03-expected-failure/division.steps.dart' as b03;
import 'bundles/04-tables-and-docstrings/echo.steps.dart' as b04;
import 'bundles/05-ambiguous-match/cukes.steps.dart' as b05;
import 'bundles/06-doc-string-mismatch/echo.steps.dart' as b06;
import 'bundles/07-row-check-mismatch/report.steps.dart' as b07;
import 'bundles/08-string-capture/greet.steps.dart' as b08;
import 'bundles/09-expected-message-mismatch/boom.steps.dart' as b09;
import 'bundles/10-error-fence-without-step/cukes.steps.dart' as b10;
import 'bundles/11-emoji-offsets/greet.steps.dart' as b11;
import 'bundles/12-combining-marks/greet.steps.dart' as b12;
import 'bundles/13-custom-parameter-type/airports.steps.dart' as b13;
import 'bundles/14-stateless-steps/squares.steps.dart' as b14;
import 'bundles/15-custom-parameter-format/money.steps.dart' as b15;
import 'bundles/16-stimulus-state-replacement/replace.steps.dart' as b16;
import 'bundles/17-unexpected-pass/quiet.steps.dart' as b17;
import 'bundles/18-multi-table-example/basket.steps.dart' as b18;
import 'bundles/19-emphasis-parameter/mention.steps.dart' as b19;
import 'bundles/20-reference-splice/library.steps.dart' as b20;
import 'bundles/21-reference-consumed/library.steps.dart' as b21;
import 'bundles/22-reference-ambiguous-anchor/library.steps.dart' as b22;
import 'bundles/23-reference-only-example/library.steps.dart' as b23;
import 'bundles/24-matching-boundaries/boundaries.steps.dart' as b24;
import 'bundles/25-reference-param-mismatch/library.steps.dart' as b25;
import 'bundles/26-partial-table-records/matching.steps.dart' as b26;
import 'bundles/27-stimulus-returns-nothing/nothing.steps.dart' as b27;
import 'bundles/28-stimulus-returns-non-state/number.steps.dart' as b28;
import 'bundles/29-shared-parameter-type/flights.steps.dart' as b29flights;
import 'bundles/29-shared-parameter-type/places.steps.dart' as b29places;
import 'bundles/31-state-release/garden.steps.dart' as b31garden;
import 'bundles/31-state-release/house.steps.dart' as b31house;
import 'bundles/30-float-parameter/halves.steps.dart' as b30;
import 'bundles/32-tag-comments/total.steps.dart' as b32;
import 'bundles/33-oath-without-examples/total.steps.dart' as b33;
import 'bundles/34-tagged-empty-oath/total.steps.dart' as b34;
import 'bundles/35-soft-line-breaks/coach.steps.dart' as b35;
import 'bundles/36-example-without-sensor/total.steps.dart' as b36;
import 'bundles/37-image-comparison/shapes.steps.dart' as b37;
import 'bundles/38-comparator-wildcard/shapes.steps.dart' as b38;
import 'bundles/39-replacement/replacement.steps.dart' as b39;

// A getter per bundle, not the value: a `Steps` is built by its file's
// top-level initializer, which must run when the bundle is asked for. A bundle
// lists its step files in name order, the order every port loads them in.
final fixtures = <String, List<Steps<Object?>> Function()>{
  '01-roman-numerals': () => [b01.fixture],
  '02-context-isolation': () => [b02.fixture],
  '03-expected-failure': () => [b03.fixture],
  '04-tables-and-docstrings': () => [b04.fixture],
  '05-ambiguous-match': () => [b05.fixture],
  '06-doc-string-mismatch': () => [b06.fixture],
  '07-row-check-mismatch': () => [b07.fixture],
  '08-string-capture': () => [b08.fixture],
  '09-expected-message-mismatch': () => [b09.fixture],
  '10-error-fence-without-step': () => [b10.fixture],
  '11-emoji-offsets': () => [b11.fixture],
  '12-combining-marks': () => [b12.fixture],
  '13-custom-parameter-type': () => [b13.fixture],
  '14-stateless-steps': () => [b14.fixture],
  '15-custom-parameter-format': () => [b15.fixture],
  '16-stimulus-state-replacement': () => [b16.fixture],
  '17-unexpected-pass': () => [b17.fixture],
  '18-multi-table-example': () => [b18.fixture],
  '19-emphasis-parameter': () => [b19.fixture],
  '20-reference-splice': () => [b20.fixture],
  '21-reference-consumed': () => [b21.fixture],
  '22-reference-ambiguous-anchor': () => [b22.fixture],
  '23-reference-only-example': () => [b23.fixture],
  '24-matching-boundaries': () => [b24.fixture],
  '25-reference-param-mismatch': () => [b25.fixture],
  '26-partial-table-records': () => [b26.fixture],
  '27-stimulus-returns-nothing': () => [b27.fixture],
  '28-stimulus-returns-non-state': () => [b28.fixture],
  '29-shared-parameter-type': () => [b29flights.fixture, b29places.fixture],
  '31-state-release': () => [b31garden.fixture, b31house.fixture],
  '30-float-parameter': () => [b30.fixture],
  '32-tag-comments': () => [b32.fixture],
  '33-oath-without-examples': () => [b33.fixture],
  '34-tagged-empty-oath': () => [b34.fixture],
  '35-soft-line-breaks': () => [b35.fixture],
  '36-example-without-sensor': () => [b36.fixture],
  '37-image-comparison': () => [b37.fixture],
  '38-comparator-wildcard': () => [b38.fixture],
  '39-replacement': () => [b39.fixture],
};

final bundlesDir = Directory('test/bundles');

List<String> bundleNames() => [
  for (final e in bundlesDir.listSync())
    if (FileSystemEntity.isDirectorySync(e.path)) e.uri.pathSegments.lastWhere((s) => s.isNotEmpty),
]..sort();

Object? golden(String bundle, String artifact) =>
    jsonDecode(File('${bundlesDir.path}/$bundle/golden/$artifact').readAsStringSync());

// A bundle's example.md plus the workspace of every `.md` beside it, parsed
// under their bare file names so `./shared.md` resolves the same in every port.
(Doc, OathWorkspace) bundleDocs(String bundle) {
  final files = [
    for (final e in Directory('${bundlesDir.path}/$bundle').listSync())
      if (e.path.endsWith('.md')) File(e.path),
  ]..sort((a, b) => a.path.compareTo(b.path));
  final docs = [for (final f in files) parse(f.uri.pathSegments.last, f.readAsStringSync())];
  return (docs.firstWhere((d) => d.path == 'example.md'), buildWorkspace(docs));
}

// A bundle may set the level of a configurable diagnostic, as
// varar.config.json's `diagnostics` does: `diagnostics.json`.
DiagnosticLevels bundleLevels(String bundle) {
  final file = File('${bundlesDir.path}/$bundle/diagnostics.json');
  if (!file.existsSync()) return const {};
  final levels = jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
  return {
    for (final MapEntry(:key, :value) in levels.entries)
      key: DiagnosticLevel.values.byName(value! as String),
  };
}

void expectGolden(Map<String, Object?> artifact, Object? golden) {
  // Through JSON and back, so the artifact is plain values like the golden.
  final actual = jsonDecode(jsonEncode(artifact));
  expect(
    deepEqual(actual, golden),
    isTrue,
    reason: const JsonEncoder.withIndent('  ').convert(actual),
  );
}

void main() {
  test('every bundle has a Dart fixture', () {
    expect(fixtures.keys.toList()..sort(), bundleNames());
  });

  for (final bundle in bundleNames()) {
    group(bundle, () {
      late LoadedSteps loaded;
      setUp(() => loaded = loadSteps(fixtures[bundle]!()));

      test('registry.json', () {
        expectGolden(toRegistryArtifact(loaded.registry), golden(bundle, 'registry.json'));
      });

      test('plan.json', () {
        final (doc, workspace) = bundleDocs(bundle);
        expectGolden(
          toPlanArtifact(plan(doc, loaded.registry, workspace, bundleLevels(bundle))),
          golden(bundle, 'plan.json'),
        );
      });

      test('trace.json', () async {
        final (doc, workspace) = bundleDocs(bundle);
        final artifacts = await runConformance(
          doc,
          loaded.registry,
          loaded.createContext,
          releaseContext: loaded.releaseContext,
          workspace: workspace,
          levels: bundleLevels(bundle),
        );
        expectGolden(artifacts.trace, golden(bundle, 'trace.json'));
      });
    });
  }
}
