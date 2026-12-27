/// The `varar.config.json` reader: a pure [parseConfig] over the text, and the
/// thin [readConfig] that reads the one file from a project root.
library;

import 'dart:convert';
import 'dart:io';

import 'package:varar_core/varar_core.dart'
    show DiagnosticLevel, DiagnosticLevels, defaultDiagnosticLevels;

/// The parsed shape of varar.config.json — pure data, shared with every port
/// (see conformance/config/README.md).
final class Config {
  const Config({
    this.docsInclude = const [],
    this.docsExclude = const [],
    this.steps = const [],
    this.snippets = const {},
    this.groups = const {},
    this.diagnostics = const {},
  });

  /// Oath discovery globs. No default: an empty `include` discovers nothing.
  final List<String> docsInclude;

  /// Globs whose matches are dropped from `docsInclude`'s. Plain globs — no
  /// `!` prefix.
  final List<String> docsExclude;
  final List<String> steps;
  final Map<String, String> snippets;

  /// Named subsets of the examples, each declared by a selector (ADR 0020).
  final Map<String, GroupSelector> groups;

  /// The level of each configurable diagnostic, by code. Sparse: a code the
  /// config does not name is absent, and the planner gives it its default.
  final DiagnosticLevels diagnostics;

  /// The canonical projection the config conformance corpus compares.
  Map<String, Object?> toJson() => {
    'docs': {'include': docsInclude, 'exclude': docsExclude},
    'steps': steps,
    'snippets': snippets,
    'groups': {for (final MapEntry(:key, :value) in groups.entries) key: value.toJson()},
    'diagnostics': {for (final MapEntry(:key, :value) in diagnostics.entries) key: value.name},
  };
}

/// A group's selector, as declared (ADR 0020).
sealed class GroupSelector {
  const GroupSelector();

  /// The canonical projection the config conformance corpus compares.
  Map<String, Object?> toJson();
}

/// Selects every example in the oaths its globs match — the `docs` shape.
final class GlobGroupSelector extends GroupSelector {
  const GlobGroupSelector({required this.include, this.exclude = const []});
  final List<String> include;
  final List<String> exclude;
  @override
  Map<String, Object?> toJson() => {'select': 'glob', 'include': include, 'exclude': exclude};
}

/// Selects the examples a selection file lists.
final class FileGroupSelector extends GroupSelector {
  const FileGroupSelector(this.path);
  final String path;
  @override
  Map<String, Object?> toJson() => {'select': 'file', 'path': path};
}

/// Selects the examples carrying any one of [tags].
final class TagGroupSelector extends GroupSelector {
  const TagGroupSelector(this.tags);
  final List<String> tags;
  @override
  Map<String, Object?> toJson() => {'select': 'tag', 'tags': tags};
}

/// A config that cannot be used: malformed JSON, an unknown key, a wrong type.
final class ConfigError implements Exception {
  ConfigError(this.message);
  final String message;
  @override
  String toString() => message;
}

const _knownKeys = {r'$schema', 'docs', 'steps', 'snippets', 'groups', 'diagnostics'};
const _knownDocsKeys = {'include', 'exclude'};

List<String> _stringList(Object? value, String key, String source) {
  if (value == null) return const [];
  if (value is! List || !value.every((v) => v is String)) {
    throw ConfigError('$source: "$key" must be an array of strings');
  }
  return value.cast<String>();
}

// A group name and a tag name share one spelling (ADR 0020).
final _name = RegExp(r'^[a-z0-9][a-z0-9-]*$');

const _selectorKeys = {
  'glob': ['select', 'include', 'exclude'],
  'file': ['select', 'path'],
  'tag': ['select', 'tags'],
};

Map<String, GroupSelector> _groups(Object? value, String source) {
  if (value == null) return const {};
  if (value is! Map<String, Object?>) throw ConfigError('$source: "groups" must be an object');
  final groups = <String, GroupSelector>{};
  for (final MapEntry(key: name, value: raw) in value.entries) {
    final where = 'groups.$name';
    if (!_name.hasMatch(name)) {
      throw ConfigError(
        '$source: group name "$name" must be lower-case letters, digits and hyphens, '
        'not starting with a hyphen',
      );
    }
    if (raw is! Map<String, Object?>) throw ConfigError('$source: "$where" must be an object');
    final select = raw['select'];
    final known = _selectorKeys[select];
    if (select is! String || known == null) {
      throw ConfigError('$source: "$where.select" must be one of glob, file, tag');
    }
    for (final key in raw.keys) {
      if (!known.contains(key)) {
        throw ConfigError(
          '$source: unknown key "$where.$key" (known for $select: ${known.skip(1).join(', ')})',
        );
      }
    }
    groups[name] = switch (select) {
      'glob' => GlobGroupSelector(
        include:
            raw['include'] == null
                ? throw ConfigError('$source: "$where.include" is required')
                : _stringList(raw['include'], '$where.include', source),
        exclude: _stringList(raw['exclude'], '$where.exclude', source),
      ),
      'file' => switch (raw['path']) {
        final String path when path.isNotEmpty => FileGroupSelector(path),
        _ => throw ConfigError('$source: "$where.path" must be a non-empty string'),
      },
      _ => TagGroupSelector(_tags(raw['tags'], where, source)),
    };
  }
  return Map.unmodifiable(groups);
}

List<String> _tags(Object? value, String where, String source) {
  if (value == null) throw ConfigError('$source: "$where.tags" is required');
  final tags = _stringList(value, '$where.tags', source);
  for (final tag in tags) {
    if (!_name.hasMatch(tag)) {
      throw ConfigError(
        '$source: tag "$tag" in "$where.tags" must be lower-case letters, digits and hyphens, '
        'not starting with a hyphen',
      );
    }
  }
  return tags;
}

// `diagnostics` maps a configurable diagnostic's code to its level. A code
// that is not configurable, or a level that is not one of the three, fails:
// a typo here would otherwise leave the default in force unnoticed.
DiagnosticLevels _diagnostics(Object? value, String source) {
  if (value == null) return const {};
  if (value is! Map<String, Object?>) throw ConfigError('$source: "diagnostics" must be an object');
  final known = defaultDiagnosticLevels.keys;
  final levels = <String, DiagnosticLevel>{};
  for (final MapEntry(key: code, value: raw) in value.entries) {
    if (!known.contains(code)) {
      throw ConfigError('$source: unknown key "diagnostics.$code" (known: ${known.join(', ')})');
    }
    final level = DiagnosticLevel.values.where((l) => l.name == raw).firstOrNull;
    if (level == null) {
      throw ConfigError('$source: "diagnostics.$code" must be one of off, warn, error');
    }
    levels[code] = level;
  }
  return Map.unmodifiable(levels);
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
      throw ConfigError(
        '$source: unknown key "$key" (known keys: docs, steps, snippets, groups, diagnostics)',
      );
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
    groups: _groups(data['groups'], source),
    diagnostics: _diagnostics(data['diagnostics'], source),
  );
}

/// Read `varar.config.json` from the project [root]. A missing file is legal
/// and yields the empty config.
Config readConfig(String root) {
  final file = File('$root${Platform.pathSeparator}varar.config.json');
  if (!file.existsSync()) return const Config();
  return parseConfig(file.readAsStringSync(), file.path);
}
