# varar_test

Run the Markdown oaths of a [Varar](https://varar.dev) project as
`package:test` tests — under `dart test` or `flutter test`: one test per example, failures anchored to the Markdown,
and a drift gate against `varar.lock`.

```dart
// test/varar_test.dart
import 'package:varar_test/varar_test.dart';

import 'varar/counter.steps.dart';

void main() => runVarar([counter]);
```

```sh
dart test                  # one test per example
dart test --name counter   # a single oath
VARAR_UPDATE=1 dart test   # accept drift and re-record varar.lock
```

## Flutter

`varar_test` also runs under `flutter test`. Pass `testWidgets` as `declare:`
and every example becomes a widget test, with its `WidgetTester` available to
the steps as `fixture<WidgetTester>()`:

```dart
void main() => runVarar([counter], declare: testWidgets);
```

Start with the [tutorial](https://varar.dev/tutorials/get-started/).
