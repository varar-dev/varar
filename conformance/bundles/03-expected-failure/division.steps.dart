// Dart sibling of division.steps.ts (bundle 03-expected-failure).
import 'package:varar/varar.dart';

final fixture = steps()
  ..stimulus('I divide {int} by {int}', (Object? state, int a, int b) {
    if (b == 0) throw Exception('division by zero');
  });
