// Dart sibling of number.steps.ts (bundle 28-stimulus-returns-non-state).
import 'package:varar/varar.dart';

// A stimulus returns the complete next state (a Ctx), or nothing. A number is
// neither, and must fail the step with ReturnShapeError rather than become the
// state the next step reads (#172). Handlers are untyped `Function`s, so this
// compiles; the check happens when the stimulus returns.
typedef Ctx = Map<String, int>;

final fixture = steps<Ctx>(() => {'a': 0})
  ..stimulus('I return the number 42 as the state', () => 42);
