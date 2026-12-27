// Dart sibling of total.steps.ts (bundle 36-example-without-sensor).
import 'package:varar/varar.dart';

typedef Ctx = ({int total});

final fixture = steps<Ctx>(() => (total: 0))
  ..stimulus('I add {int}', (Ctx state, int n) {
    if (n >= 1000) throw Exception('$n is too much');
    return (total: state.total + n);
  })
  ..sensor('The total is {int}', (Ctx state) => state.total)
  ..sensor('I add amount and expect total', (
    Ctx state,
    Map<String, String> row,
  ) {
    final total = state.total + int.parse(row['amount']!);
    return {'amount': row['amount'], 'total': '$total'};
  });
