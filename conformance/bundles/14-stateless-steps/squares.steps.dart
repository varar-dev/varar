// Dart sibling of squares.steps.ts (bundle 14-stateless-steps).
import 'package:varar/varar.dart';

// No state factory: these steps are pure — nothing to arrange, nothing to
// evolve — so steps() is called bare and handlers get no state.
final fixture = steps()
  ..stimulus('I warm up my mental math', () {})
  ..sensor(
    'The square of {int} is {int}.',
    (Object? state, int n) => [n, n * n],
  );
