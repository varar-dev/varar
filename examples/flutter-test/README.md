# Varar sample: Flutter + flutter test

A small, standalone Flutter project that runs Markdown oaths as widget tests
with [Varar](https://varar.dev), driven by `flutter test`. Copy it as the
starting point for your own project.

This sample requires Flutter 3.44 or later and Dart 3.12 or later.

The `.md` files in the `varar/` directory are the oaths — they run as tests.
`counter.md` is this sample's own: its steps pump the counter app, tap its
button and read what it shows. The others are the oaths every Varar sample
shares.

## Run it

```sh
flutter pub get
flutter test                    # one widget test per example, all green
flutter test --name counter     # run a single oath
VARAR_UPDATE=1 flutter test     # accept drift (rewrites varar.lock)
```

## How it fits together

- **`test/varar_test.dart`** calls `runVarar([...], declare: testWidgets)`.
  `declare:` is what makes every example a Flutter widget test; without it each
  would be a plain `test`.
- **`test/varar/counter.steps.dart`** puts the running example's
  `WidgetTester` — `fixture<WidgetTester>()` — into the state, so every step of
  the example shares it.
- **`lib/counter_app.dart`** is the widget under test; `lib/*.dart` also holds
  the domain code the shared oaths exercise.
- Everything else — `varar.config.json`, the step files, `varar.lock` — works
  exactly as in the [Dart sample](../dart-test).
- **`pubspec_overrides.yaml`** exists only inside the varar monorepo, where it
  points the sample at the local packages.
