import 'package:flutter_test/flutter_test.dart';
import 'package:varar_test/varar_test.dart';

import 'varar/deep_thought.steps.dart';

// Runs every Markdown oath matched by varar.config.json — one widget test per
// example — through the package:test adapter. `declare: testWidgets` is what
// makes each example a widget test, with its WidgetTester available to the
// steps as fixture<WidgetTester>(). Dart has no import-for-side-effect, so
// each step file's steps are listed here.
//
//   flutter test                     # one test per example
//   VARAR_UPDATE=1 flutter test      # accept drift
void main() => runVarar([deepThought], declare: testWidgets);
