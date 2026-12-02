import 'dart:io';

import 'package:varar_core/varar_core.dart';

/// The filesystem [BaselineStore]: `varar.lock` at the project root. The core
/// owns the format; this only reads and writes the raw text. Synchronous, so
/// an adapter that declares its tests synchronously can reconcile as it goes.
final class FileBaselineStore implements BaselineStore {
  FileBaselineStore(this.root);
  final String root;

  File get _lock => File('$root${Platform.pathSeparator}$lockFileName');

  // Where a version 2 baseline lived (ADR 0017). Read only while varar.lock is
  // absent; the first write deletes it.
  File get _legacy => File('$root${Platform.pathSeparator}$legacyLockFileName');

  /// The lock's text: varar.lock, else a legacy varar.lock.json being
  /// migrated, else null (no baseline yet).
  @override
  String? read() {
    for (final file in [_lock, _legacy]) {
      if (file.existsSync()) return file.readAsStringSync();
    }
    return null;
  }

  /// Write varar.lock, and retire a legacy varar.lock.json so the project is
  /// left with exactly one baseline.
  @override
  void write(String contents) {
    _lock.parent.createSync(recursive: true);
    _lock.writeAsStringSync(contents);
    if (_legacy.existsSync()) _legacy.deleteSync();
  }
}
