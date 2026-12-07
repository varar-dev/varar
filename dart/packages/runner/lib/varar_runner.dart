/// The imperative shell shared by Varar's Dart test adapters: oath discovery
/// (the shared glob semantics), the filesystem `varar.lock` baseline store,
/// planning and naming examples, failure rendering, and the run-result writer.
/// It contains no pipeline logic — it delegates to `varar_core`.
library;

export 'src/baseline_store.dart';
export 'src/discovery.dart';
export 'src/group.dart';
export 'src/render.dart';
export 'src/results.dart';
export 'src/run.dart';
