// Releasing an example's state (ADR 0021). The core never performs a release —
// that is a side effect — it calls the `ReleaseContext` port and reports what
// the port says went wrong. A release error is reported IN ADDITION to what
// happened in the example, never instead of it:
//
// - the example failed: its `StepFailure` is thrown as before, carrying the
//   release errors in `releaseFailures`;
// - the example passed: a [ReleaseError] is thrown, holding every release
//   error. It has no step and no source span — the example's steps all passed.

import 'errors.dart';

/// Identifies one run of one example to the context ports. Opaque: the core
/// never reads it, and a shell uses it only as a key — so it can tell one
/// example's resources from another's even when examples run concurrently.
final class ExampleScope {}

/// One error raised while releasing an example's state, with where it was
/// raised.
final class ReleaseFailure {
  const ReleaseFailure(this.error, this.stackTrace);
  final Object error;
  final StackTrace stackTrace;

  String get message => errorMessage(error);
}

/// What failed the example's release, wherever it rides: on the example's own
/// `StepFailure` when the example failed, or in the [ReleaseError] thrown when
/// it passed. Empty when release raised nothing.
List<ReleaseFailure> readReleaseFailures(Object? error) => switch (error) {
  ReleaseError(:final failures) => failures,
  StepFailure(:final releaseFailures) => releaseFailures,
  _ => const [],
};
