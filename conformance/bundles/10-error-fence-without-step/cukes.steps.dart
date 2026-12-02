// Dart sibling of cukes.steps.ts (bundle 10-error-fence-without-step).
import 'package:varar/varar.dart';

// The prose matches no step, so the `error` fence has nothing to run →
// error-fence-without-step diagnostic, and the example is dropped.
final fixture = steps()..stimulus('I have {int} cukes', () {});
