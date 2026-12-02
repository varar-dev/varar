# varar

Executable Markdown documentation: write examples that read like prose, and run
them as tests. This is the Dart author API of [Varar](https://varar.dev) — what
a `*.steps.dart` file imports.

```dart
import 'package:varar/varar.dart';

typedef Ctx = ({int count});

final counter = steps<Ctx>(() => (count: 0))
  ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
  ..sensor('The count is {int}', (Ctx state) => state.count);
```

A `stimulus` drives the software and returns the next state; a `sensor`
observes, and what it returns is compared against the Markdown. Run the oaths
with [`varar_test`](https://pub.dev/packages/varar_test).

Start with the [tutorial](https://varar.dev/tutorials/get-started/).
