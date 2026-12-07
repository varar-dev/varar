/// The Varar author API: `steps(factory)` and its `stimulus` / `sensor` /
/// `param` — everything a `*.steps.dart` file calls.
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

export 'src/internal.dart' show Steps, steps;
export 'src/run_context.dart' show RunContext;
