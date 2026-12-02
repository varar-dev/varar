// Dart sibling of report.steps.ts (bundle 07-row-check-mismatch).
import 'package:varar/varar.dart';

final fixture = steps()
  // Header-bound row step: returns its computed columns; the core diffs them
  // against the row's cells. score 99 ≠ 10 → a cell mismatch.
  ..sensor('I report the score and grade', () => {'score': '99', 'grade': 'A'});
