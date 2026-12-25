import 'package:varar_test/varar_test.dart';

import 'varar/deep_thought.steps.dart';

// Runs every Markdown oath matched by varar.config.json — one test per
// example — through the package:test adapter. Dart has no
// import-for-side-effect, so each step file's steps are listed here.
//
//   dart test                        # one test per example
//   dart test --reporter expanded    # lists every example
//   VARAR_UPDATE=1 dart test         # accept drift
void main() => runVarar([deepThought]);
