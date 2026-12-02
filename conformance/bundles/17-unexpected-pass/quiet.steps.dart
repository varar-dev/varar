// Dart sibling of quiet.steps.ts (bundle 17-unexpected-pass).
import 'package:varar/varar.dart';

// The example carries an `error` fence, so it asserts a failure. This stimulus
// throws nothing, so the fence inverts into an unexpected pass.
final fixture = steps()..stimulus('I do nothing at all', () {});
