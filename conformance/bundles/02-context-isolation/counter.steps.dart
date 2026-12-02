// Dart sibling of counter.steps.ts (bundle 02-context-isolation).
import 'package:varar/varar.dart';

typedef Ctx = ({int count});

final fixture = steps<Ctx>(() => (count: 0))
  ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
  // One slot ({int}): return the observed count and the core compares it
  // against the number in the document.
  ..sensor('The count is {int}', (Ctx state) => state.count);
