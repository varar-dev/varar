/// The `varar.config.json` reader: a pure [parseConfig] over the text, and the
/// thin [readConfig] that reads the one file from a project root.
library;

import 'dart:convert';
import 'dart:io';

/// The parsed shape of varar.config.json — pure data, shared with every port
/// (see conformance/config/README.md).
final class Config {
  const Config({
    this.docsInclude = const [],
    this.docsExclude = const [],
    this.steps = const [],
    this.snippets = const {},
  });

  /// Oath discovery globs. No default: an empty `include` discovers nothing.
  final List<String> docsInclude;

  /// Globs whose matches are dropped from `docsInclude`'s. Plain globs — no
  /// `!` prefix.
  final List<String> docsExclude;
  final List<String> steps;
  final Map<String, String> snippets;

  /// The canonical projection the config conformance corpus compares.
  Map<String, Object?> toJson() => {
    'docs': {'include': docsInclude, 'exclude': docsExclude},
    'steps': steps,
    'snippets': snippets,
  };
}

/// A config that cannot be used: malformed JSON, an unknown key, a wrong type.
final class ConfigError implements Exception {
  ConfigError(this.message);
  final String message;
  @override
  String toString() => message;
}

const _knownKeys = {r'$schema', 'docs', 'steps', 'snippets'};
const _knownDocsKeys = {'include', 'exclude'};

List<String> _stringList(Object? value, String key, String source) {
  if (value == null) return const [];
  if (value is! List || !value.every((v) => v is String)) {
    throw ConfigError('$source: "$key" must be an array of strings');
  }
  return value.cast<String>();
}

/// Parse the TEXT of a varar.config.json. Pure: nothing is read from [source],
/// which only labels errors (a path, a URL, `<memory>`). Fails loudly — a
/// typo'd config that silently discovers nothing is what this refuses.
Config parseConfig(String text, String source) {
  final Object? data;
  try {
    data = jsonDecode(text);
  } on FormatException catch (e) {
    throw ConfigError('$source: invalid JSON: ${e.message}');
  }
  if (data is! Map<String, Object?>) throw ConfigError('$source: top level must be an object');
  for (final key in data.keys) {
    if (!_knownKeys.contains(key)) {
      throw ConfigError('$source: unknown key "$key" (known keys: docs, steps, snippets)');
    }
  }
  var include = const <String>[];
  var exclude = const <String>[];
  final docs = data['docs'];
  if (docs != null) {
    if (docs is! Map<String, Object?>) throw ConfigError('$source: "docs" must be an object');
    for (final key in docs.keys) {
      if (!_knownDocsKeys.contains(key)) {
        throw ConfigError('$source: unknown key "docs.$key" (known: include, exclude)');
      }
    }
    include = _stringList(docs['include'], 'docs.include', source);
    exclude = _stringList(docs['exclude'], 'docs.exclude', source);
  }
  var snippets = const <String, String>{};
  final rawSnippets = data['snippets'];
  if (rawSnippets != null) {
    if (rawSnippets is! Map<String, Object?> || !rawSnippets.values.every((v) => v is String)) {
      throw ConfigError('$source: "snippets" must be an object of strings');
    }
    snippets = rawSnippets.cast<String, String>();
  }
  return Config(
    docsInclude: include,
    docsExclude: exclude,
    steps: _stringList(data['steps'], 'steps', source),
    snippets: snippets,
  );
}

/// Read `varar.config.json` from the project [root]. A missing file is legal
/// and yields the empty config.
Config readConfig(String root) {
  final file = File('$root${Platform.pathSeparator}varar.config.json');
  if (!file.existsSync()) return const Config();
  return parseConfig(file.readAsStringSync(), file.path);
}
