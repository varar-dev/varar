---
pagefind: false
banner:
  content: This page is from the old docs. It is being replaced.
title: Test Flutter widgets from an oath
description: Run your Markdown oaths under flutter test, with steps that pump, tap and read real widgets.
draft: true
---

This guide shows you how to run Varar oaths as Flutter widget tests, so a step
can pump a widget, tap it, and read what it shows.

It assumes a Flutter project and Varar's Dart setup from
[Get started on your computer](/old/tutorials/get-started/): a `varar.config.json`,
oaths in `varar/`, and step files in `test/varar/`.

## 1. Install the packages

```bash
flutter pub add dev:varar dev:varar_test
```

`varar_test` runs under `flutter test` as well as `dart test`. Pub picks the
`package:test` version that matches your Flutter SDK's own pin.

## 2. Declare the examples as widget tests

In `test/varar_test.dart`, pass `testWidgets` as `declare:`:

```dart
import 'package:flutter_test/flutter_test.dart';
import 'package:varar_test/varar_test.dart';

import 'varar/counter.steps.dart';

void main() => runVarar([counter], declare: testWidgets);
```

Every example now runs as its own widget test. Without `declare:`, each one is a
plain `test`, which is all a step needs when it doesn't touch widgets.

## 3. Reach the tester from your steps

`fixture<WidgetTester>()` returns the tester of the example that is running.
Put it in the state, so every step of the example shares it:

```dart
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:my_app/counter_app.dart';
import 'package:varar/varar.dart';
import 'package:varar_test/varar_test.dart';

typedef Ctx = ({WidgetTester tester});

int _shown(WidgetTester tester) =>
    int.parse(tester.widget<Text>(find.byKey(const Key('count'))).data!);

final counter = steps<Ctx>(() => (tester: fixture<WidgetTester>()))
  ..stimulus('The app starts', (Ctx state) async {
    await state.tester.pumpWidget(const CounterApp());
  })
  ..stimulus('I tap the plus button twice', (Ctx state) async {
    for (var i = 0; i < 2; i++) {
      await state.tester.tap(find.byTooltip('Increment'));
      await state.tester.pump();
    }
  })
  ..sensor('the counter shows {int}', (Ctx state) => _shown(state.tester));
```

Write the oath the way you would describe the screen:

```markdown
The app starts. I tap the plus button twice, and the counter shows 2.
```

## 4. Run it

```bash
flutter test
flutter test --name counter     # one oath
VARAR_UPDATE=1 flutter test     # accept drift
```

A sensor that reads the wrong number fails on the number in the Markdown, as in
any other Varar test.

## Things to know

- A widget test runs in fake time. A step that waits on real I/O — a network
  call, a file — must wrap it in `tester.runAsync`, as any widget test must.
- Oaths are read from the project directory, so they run under `flutter test`
  on your machine. Device-side `integration_test` runs are not supported.

The [flutter-test sample project](https://github.com/varar-dev/varar/tree/main/examples/flutter-test)
is a complete, runnable copy.
