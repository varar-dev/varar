// Dart sibling of nothing.steps.ts (bundle 27-stimulus-returns-nothing).
import 'package:varar/varar.dart';

// The second stimulus returns nothing. The state it was handed must carry on
// to the sensor untouched, so `a` reads back 1. An executor that stored the
// "nothing" as the next state would read back 0 — which is what this bundle
// pins against (#171).
typedef Ctx = Map<String, int>;

final fixture = steps<Ctx>(() => {'a': 0})
  ..stimulus('I set a to 1', () => {'a': 1})
  ..stimulus('I change nothing', () => null)
  ..sensor('Then a is {int}', (Ctx? state) => state?['a'] ?? 0);
