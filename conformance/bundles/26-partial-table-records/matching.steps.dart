// Dart sibling of matching.steps.ts (bundle 26-partial-table-records).
import 'package:varar/varar.dart';

// How far apart the two days are decides the verdict: the same day is high,
// up to two days medium, three days low, and beyond that no match.
String verdict(String paid, String posted) {
  final days = (int.parse(posted) - int.parse(paid)).abs();
  if (days == 0) return 'high';
  if (days <= 2) return 'medium';
  if (days == 3) return 'low';
  return 'no match';
}

final fixture = steps()
  // A whole-table check that returns records with only the column it computes
  // (#114): the inputs and the "why" column are for people, and are not
  // checked.
  ..sensor(
    'Each pair below is judged on its days alone:',
    (Object? state, List<List<String>> rows) => [
      for (final row in rows.skip(1)) {'verdict': verdict(row[0], row[1])},
    ],
  )
  // A misspelt key names no column, so it is a shape error rather than a row
  // that silently checks nothing.
  ..sensor(
    'Each pair below is judged with a typo:',
    (Object? state, List<List<String>> rows) => [
      for (final _ in rows.skip(1)) {'verdcit': 'high'},
    ],
  );
