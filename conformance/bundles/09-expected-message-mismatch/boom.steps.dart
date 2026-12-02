// Dart sibling of boom.steps.ts (bundle 09-expected-message-mismatch).
import 'package:varar/varar.dart';

final fixture = steps()
  // Throws a message that does NOT contain the expected substring "expected
  // message", so the expected failure is NOT satisfied → the example fails.
  ..stimulus('I always boom', () {
    throw Exception('actual different error');
  });
