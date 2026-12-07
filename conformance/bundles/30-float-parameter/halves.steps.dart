// Dart sibling of halves.steps.ts (bundle 30-float-parameter).
import 'package:varar/varar.dart';

// The built-in {float}: a whole number, a negative fraction and an exponent
// all match it, and arrive as doubles.
final fixture = steps()
  ..sensor(
    'Half of {float} is {float}.',
    (Object? state, double x) => [x, x / 2],
  );
