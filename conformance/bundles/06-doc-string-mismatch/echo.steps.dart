// Dart sibling of echo.steps.ts (bundle 06-doc-string-mismatch).
import 'package:varar/varar.dart';

final fixture = steps()
  // Returns the WRONG string (bare — the doc string is the only slot); the
  // core compares it to the doc string → a cell mismatch in the trace.
  ..sensor('I echo the following:', (Object? state, String doc) => 'goodbye');
