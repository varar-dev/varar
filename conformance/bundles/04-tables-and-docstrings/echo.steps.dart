// Dart sibling of echo.steps.ts (bundle 04-tables-and-docstrings).
import 'package:varar/varar.dart';

final fixture = steps()
  // The doc string is this sensor's only slot, so it is returned bare; the
  // core compares it against the input, and equal content passes.
  ..sensor('I echo the following:', (Object? state, String doc) => doc);
