/// The Varar author API: `steps(factory)` and its `stimulus` / `sensor` /
/// `param` / `comparator` — everything a `*.steps.dart` file calls.
///
/// ```dart
/// import 'package:varar/varar.dart';
///
/// typedef Ctx = ({int count});
///
/// final counter = steps<Ctx>(() => (count: 0))
///   ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
///   ..sensor('The count is {int}', (Ctx state) => state.count);
/// ```
library;

// What a step and a comparator are handed for an image block, and what a
// comparator answers (ADR 0023).
export 'package:varar_core/varar_core.dart' show ImageContent, ImageMismatch, ImageReference;

export 'src/internal.dart' show Steps, steps;
export 'src/run_context.dart' show RunContext;
