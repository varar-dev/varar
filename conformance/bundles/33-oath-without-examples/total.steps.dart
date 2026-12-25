// Dart sibling of total.steps.ts (bundle 33-oath-without-examples).
import 'package:varar/varar.dart';

typedef Ctx = ({int total});

// Nothing in this oath matches these steps: it is all prose.
final fixture = steps<Ctx>(() => (total: 0))
  ..stimulus('I add {int}', (Ctx state, int n) => (total: state.total + n))
  ..sensor('The total is {int}', (Ctx state) => state.total)
  ..sensor('I add amount and expect total', (
    Ctx state,
    Map<String, String> row,
  ) {
    final total = state.total + int.parse(row['amount']!);
    return {'amount': row['amount'], 'total': '$total'};
  });
