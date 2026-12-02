// Dart sibling of mention.steps.ts (bundle 19-emphasis-parameter).
import 'package:varar/varar.dart';

// {emph} is a built-in parameter type: Markdown emphasis, with only the inner
// text passed to the handler. Matching is what conformance pins here.
final fixture = steps()..stimulus('I mention {emph}', () {});
