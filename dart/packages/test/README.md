# varar_test

Run the Markdown oaths of a [Varar](https://varar.dev) project as
`package:test` tests: one test per example, failures anchored to the Markdown,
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

Start with the [tutorial](https://varar.dev/tutorials/get-started/).
