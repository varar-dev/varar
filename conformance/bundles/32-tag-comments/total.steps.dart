// Dart sibling of total.steps.ts (bundle 32-tag-comments).
import 'package:varar/varar.dart';

typedef Ctx = ({int total});

// Tags change what is selected, never what runs: these steps only add up.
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
