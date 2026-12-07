// Selectors (ADR 0020): what a group is made of. Each is a pure function from
// the project's planned examples to a subset of them. The shell does the
// reading — the config, the selection file's text, the oath paths a glob
// matches, `VARAR_GROUP` — and passes the results in.

import 'errors.dart';

/// An example as a selector sees it: the oath it is in (project-relative,
/// forward slashes — the same spelling `varar.lock` uses), its key, its tags.
abstract interface class SelectableExample {
  String get oathPath;
  String get key;
  List<String> get tags;
}

/// A selector with everything outside the core already read.
sealed class ResolvedSelector {
  const ResolvedSelector();
}

/// A `glob` selector: the oath paths its include/exclude globs match, resolved
/// the way `docs` is resolved.
final class GlobSelector extends ResolvedSelector {
  const GlobSelector(this.oathPaths);
  final List<String> oathPaths;
}

/// A `file` selector: the selection file's path (for messages) and its text.
final class FileSelector extends ResolvedSelector {
  const FileSelector({required this.path, required this.text});
  final String path;
  final String text;
}

/// A `tag` selector: any one of [tags] selects an example.
final class TagSelector extends ResolvedSelector {
  const TagSelector(this.tags);
  final List<String> tags;
}

/// The examples [selector] picks, in the order given. Throws [SelectionError]
/// when a selection file line selects nothing.
List<E> selectExamples<E extends SelectableExample>(ResolvedSelector selector, List<E> examples) {
  switch (selector) {
    case GlobSelector(:final oathPaths):
      final paths = oathPaths.toSet();
      return List.unmodifiable(examples.where((ex) => paths.contains(ex.oathPath)));
    case TagSelector(:final tags):
      final wanted = tags.toSet();
      return List.unmodifiable(examples.where((ex) => ex.tags.any(wanted.contains)));
    case FileSelector(:final path, :final text):
      return _selectByFile(path, text, examples);
  }
}

// A selection file has the lines of `varar.lock` (ADR 0017), without its
// header: `path<TAB>key` selects that example, a path alone the whole oath.
// Blank lines and `#` lines are ignored; order and duplicates don't matter.
List<E> _selectByFile<E extends SelectableExample>(String file, String text, List<E> examples) {
  final wholeOaths = <String>{};
  final keys = <String>{};
  final errors = <String>[];
  final lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    final raw = lines[i];
    final line = raw.endsWith('\r') ? raw.substring(0, raw.length - 1) : raw;
    if (line.trim().isEmpty || line.startsWith('#')) continue;
    final where = '$file:${i + 1}';
    final tab = line.indexOf('\t');
    if (tab == -1) {
      if (!examples.any((ex) => ex.oathPath == line)) {
        errors.add('$where: no example is in $line');
      }
      wholeOaths.add(line);
      continue;
    }
    final path = line.substring(0, tab);
    final key = line.substring(tab + 1);
    if (!examples.any((ex) => ex.oathPath == path && ex.key == key)) {
      errors.add('$where: no example in $path has the key "$key"');
    }
    keys.add('$path\t$key');
  }
  if (errors.isNotEmpty) throw SelectionError(errors.join('\n'));
  return List.unmodifiable(
    examples.where(
      (ex) => wholeOaths.contains(ex.oathPath) || keys.contains('${ex.oathPath}\t${ex.key}'),
    ),
  );
}
