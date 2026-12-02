// Dart sibling of greet.steps.ts (bundle 12-combining-marks).
import 'package:varar/varar.dart';

final fixture = steps()
  // One slot: echoing the capture back makes the core compare it against the
  // document, which is what exercises the combining-mark span offsets.
  ..sensor('I greet {string}', (Object? state, String name) => name);
