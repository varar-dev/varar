// Dart sibling of cukes.steps.ts (bundle 05-ambiguous-match).
import 'package:varar/varar.dart';

// Both expressions match "I have 5 cukes" → ambiguous-match diagnostic.
final fixture = steps()
  ..stimulus('I have {int} cukes', () {})
  ..stimulus('I have 5 cukes', () {});
