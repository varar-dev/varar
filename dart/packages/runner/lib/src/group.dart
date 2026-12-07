import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:varar_config/varar_config.dart';
import 'package:varar_core/varar_core.dart';

import 'discovery.dart';

// The shell half of ADR 0020: which group this run picked, and its selector
// with everything outside the core already read. The core's selectExamples
// does the picking.

/// The group `VARAR_GROUP` names in [env], or null when it is unset or empty —
/// then every example runs.
String? groupFromEnv(Map<String, String> env) {
  final group = env['VARAR_GROUP'];
  return group == null || group.isEmpty ? null : group;
}

/// A run that picks a group the config does not declare must fail before any
/// example runs — never fall back to running everything, or nothing.
String unknownGroupMessage(String group, Iterable<String> declared) {
  final names = declared.toList()..sort();
  return 'VARAR_GROUP=$group names no group in varar.config.json'
      '${names.isEmpty ? ' (it declares no groups)' : ' (declared: ${names.join(', ')})'}';
}

/// The selector of [group], resolved against the project at [root]:
/// - glob: the discovered oaths its globs match, as `docs` is matched;
/// - file: the selection file's text;
/// - tag: the tags.
///
/// [oathPaths] are the discovered oaths (POSIX, relative to [root]): a glob
/// never selects an oath `docs` does not discover. Throws [SelectionError] for
/// an undeclared group or a missing selection file.
ResolvedSelector resolveGroup(
  String root,
  Config config,
  String group,
  Iterable<String> oathPaths,
) {
  switch (config.groups[group]) {
    case null:
      throw SelectionError(unknownGroupMessage(group, config.groups.keys));
    case GlobGroupSelector(:final include, :final exclude):
      final discovered = oathPaths.toSet();
      return GlobSelector(
        List.unmodifiable([
          for (final f in findFiles(root, include, exclude))
            if (discovered.contains(toOathPath(root, f))) toOathPath(root, f),
        ]),
      );
    case FileGroupSelector(:final path):
      final file = File(p.join(root, path));
      if (!file.existsSync()) {
        throw SelectionError('$path: the selection file of group "$group" does not exist');
      }
      return FileSelector(path: path, text: file.readAsStringSync());
    case TagGroupSelector(:final tags):
      return TagSelector(tags);
  }
}
