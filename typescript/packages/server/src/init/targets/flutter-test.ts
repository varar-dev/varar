import type { InitTarget } from '../types.ts'
import { type DartFlavour, isFlutter, planDart } from './dart-test.ts'

// The same setup as dart-test, run by `flutter test`: each example is a widget
// test, so the steps can reach its WidgetTester.
const FLUTTER: DartFlavour = {
  id: 'flutter-test',
  tool: 'flutter',
  glue: `import 'package:flutter_test/flutter_test.dart';
import 'package:varar_test/varar_test.dart';

import 'varar/deep_thought.steps.dart';

// Runs every Markdown oath matched by varar.config.json — one widget test per
// example — through the package:test adapter. \`declare: testWidgets\` is what
// makes each example a widget test, with its WidgetTester available to the
// steps as fixture<WidgetTester>(). Dart has no import-for-side-effect, so
// each step file's steps are listed here.
//
//   flutter test                     # one test per example
//   VARAR_UPDATE=1 flutter test      # accept drift
void main() => runVarar([deepThought], declare: testWidgets);
`,
  // The two SDK packages are what make this a Flutter project, so they are
  // written here; the Varar packages are added by `flutter pub add`.
  manifest: `name: oaths
publish_to: none
environment:
  sdk: ^3.7.0
dependencies:
  flutter:
    sdk: flutter
dev_dependencies:
  flutter_test:
    sdk: flutter
`,
  testPackage: 'flutter_test',
  testPackageArg: 'dev:flutter_test@{sdk: flutter}',
}

export const flutterTest: InitTarget = {
  id: FLUTTER.id,
  language: 'dart',
  detect: (project) => {
    const manifest = project.read('pubspec.yaml')
    return manifest !== undefined && isFlutter(manifest)
      ? 'pubspec.yaml takes a package from the Flutter SDK'
      : undefined
  },
  plan: (project, _checks, version) => planDart(FLUTTER, project, version),
}
