// What a state factory receives: the run context of one example (ADR 0021).
//
// A factory that acquires something — a server, a browser page, a database
// connection — hands it to `use` together with how to release it. `use`
// remembers both for this example and returns the resource. When the example
// ends, whatever happened, Varar calls the release functions, last first.
// Dart has no disposal protocol, so the release is given where the resource is
// acquired, and does not depend on what later stimuli make of the state.

import 'dart:async';

import 'package:varar_core/varar_core.dart';

/// The run context of one example, as a state factory sees it.
///
/// ```dart
/// final library = steps<Ctx>((RunContext run) async {
///   final server = run.use(await Server.start(), (s) => s.stop());
///   return (server: server, fee: 0);
/// });
/// ```
abstract interface class RunContext {
  /// Remember [resource] and how to [release] it when the example ends, and
  /// return [resource]. Releases run after the last step, whatever happened,
  /// last registered first, each awaited; one that throws does not stop the
  /// others, and its error is reported beside the example's own outcome.
  T use<T>(T resource, FutureOr<void> Function(T resource) release);

  /// What failed the example — the error a step threw, or the mismatch error
  /// for a sensor. Null while the example runs and when it passed; set before
  /// any release runs, so a release can capture evidence (a screenshot, a
  /// server log). Read-only: looking cannot change the verdict.
  Object? get failure;

  /// The group picked for this run with `VARAR_GROUP` (ADR 0020), or null
  /// when none was: every example runs. One switch can then drive both which
  /// examples run and which driver the state is assembled from.
  String? get group;
}

/// The shell's side of one example's run context for one step file.
final class ExampleRun {
  /// [group] is the group picked for the run (ADR 0020), handed to the
  /// factory on the run context.
  ExampleRun({this.group});
  final String? group;
  late final RunContext context = _Context(this);
  final _releases = <Future<void> Function()>[];
  Object? _failure;
  var _released = false;

  /// Release everything `use` was given, last first. One release that throws
  /// does not stop the others; every error is returned.
  Future<List<ReleaseFailure>> release(Object? failure) async {
    _failure = failure;
    _released = true;
    final errors = <ReleaseFailure>[];
    for (final release in _releases.reversed) {
      try {
        await release();
      } catch (err, stackTrace) {
        errors.add(ReleaseFailure(err, stackTrace));
      }
    }
    _releases.clear();
    return errors;
  }
}

final class _Context implements RunContext {
  _Context(this._run);
  final ExampleRun _run;

  @override
  T use<T>(T resource, FutureOr<void> Function(T resource) release) {
    if (_run._released) {
      throw StateError("use() was called after the example's state was released");
    }
    _run._releases.add(() async => release(resource));
    return resource;
  }

  @override
  Object? get failure => _run._failure;

  @override
  String? get group => _run.group;
}
