import 'dart:async';

import 'diagnostics.dart';

/// Where the executor hands each example to a test framework.
abstract interface class TestSink {
  /// `lines` are the 1-based source lines of the example's steps.
  void example(String name, Future<void> Function() run, List<int> lines);
}

abstract interface class Reporter {
  void diagnostic(Diagnostic d);
}

/// Persistence port for the drift baseline (`varar.lock`, ADR 0017). The core
/// owns the format and reads/writes raw text through this port. `read` returns
/// the lock's contents, or null when there is no baseline yet.
abstract interface class BaselineStore {
  FutureOr<String?> read();
  FutureOr<void> write(String contents);
}
