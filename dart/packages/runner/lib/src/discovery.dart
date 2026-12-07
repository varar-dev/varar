import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:varar_config/varar_config.dart';

/// Translate a glob (`/**/`, `/**`, `**/`, `**`, `*`, `?`) to an anchored
/// regexp — the same translation every port's runner uses.
RegExp globToRegex(String pattern) {
  final out = StringBuffer('^');
  var i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith('/**/', i)) {
      out.write('/(?:.+/)?');
      i += 4;
    } else if (pattern.startsWith('/**', i) && i + 3 == pattern.length) {
      out.write('(?:/.*)?');
      i += 3;
    } else if (pattern.startsWith('**/', i)) {
      out.write('(?:.*/)?');
      i += 3;
    } else if (pattern.startsWith('**', i)) {
      out.write('.*');
      i += 2;
    } else if (pattern[i] == '*') {
      out.write('[^/]*');
      i++;
    } else if (pattern[i] == '?') {
      out.write('[^/]');
      i++;
    } else {
      out.write(RegExp.escape(pattern[i]));
      i++;
    }
  }
  out.write(r'$');
  return RegExp(out.toString());
}

bool _matchesAny(String rel, List<String> globs) => globs.any((g) => globToRegex(g).hasMatch(rel));

/// An oath's identity: its path relative to the project root, POSIX
/// separators. The same string keys varar.lock and `.varar/<oathPath>.json`, and
/// it is what `parse()` gets as the document's path, so a relative reference
/// from one oath to another resolves the same in every port (ADR 0016).
String toOathPath(String root, String path) {
  final rel = p.relative(path, from: root);
  return (rel == '.' ? path : rel).split(p.separator).join('/');
}

/// Whether [path] matches an include glob and no exclude glob.
bool matchOath(String path, List<String> include, List<String> exclude, String root) {
  final rel = toOathPath(root, path);
  return _matchesAny(rel, include) && !_matchesAny(rel, exclude);
}

// Directories no oath lives in, and that are large enough to be worth not
// walking: version control and the tool's own caches.
const _skipped = {'.git', '.dart_tool'};

void _walk(Directory dir, List<String> out) {
  final List<FileSystemEntity> entries;
  try {
    entries = dir.listSync(followLinks: false);
  } on FileSystemException {
    return;
  }
  for (final entry in entries) {
    final name = p.basename(entry.path);
    // Follow links: a symlinked `.md` oath must be discovered.
    final type = FileSystemEntity.typeSync(entry.path);
    if (type == FileSystemEntityType.directory) {
      if (!_skipped.contains(name)) _walk(Directory(entry.path), out);
    } else if (type == FileSystemEntityType.file) {
      out.add(entry.path);
    }
  }
}

/// Every file under [root] matching a `docs.include` glob and no
/// `docs.exclude` glob, sorted by oath path.
List<String> findOaths(Config config, String root) =>
    findFiles(root, config.docsInclude, config.docsExclude);

/// Every file under [root] matching an [include] glob and no [exclude] glob,
/// sorted by oath path — how `docs` and a group's `glob` selector are matched.
List<String> findFiles(String root, List<String> include, List<String> exclude) {
  final files = <String>[];
  _walk(Directory(root), files);
  final kept = [
    for (final p in files)
      if (matchOath(p, include, exclude, root)) p,
  ];
  return kept..sort((a, b) => toOathPath(root, a).compareTo(toOathPath(root, b)));
}
