import 'dart:async';

import 'package:cucumber_expressions/cucumber_expressions.dart';

import 'cell_diff.dart';
import 'comparator.dart';
import 'errors.dart';
import 'expression.dart';
import 'step_index.dart';
import 'step_role.dart';

/// A step handler as the core calls it: the state, then the step's arguments
/// (the expression's captures, then a trailing data table or doc string).
typedef StepHandler = FutureOr<Object?> Function(Object? state, List<Object?> args);

/// How a `{string}` is written: in double quotes, in single quotes when the
/// text has a double quote and no single one, and with the double quotes
/// escaped when it has both.
String formatString(Object? value) {
  final text = '$value';
  if (!text.contains('"')) return '"$text"';
  if (!text.contains("'")) return "'$text'";
  return '"${text.replaceAll('"', r'\"')}"';
}

/// A parameter type's display formatter: value → the document's notation.
/// Presentation only — never part of matching or comparison verdicts.
typedef ParameterFormat = String Function(Object? value);

final class StepRegistration {
  const StepRegistration({
    required this.expression,
    required this.expressionSourceFile,
    required this.expressionSourceLine,
    required this.handler,
    required this.kind,
    required this.compiled,
    required this.scan,
  });
  final String expression;
  final String expressionSourceFile;
  final int expressionSourceLine;
  final StepHandler handler;
  final StepKind kind;
  final CompiledExpression compiled;
  final StepScan scan;
}

/// An author-defined parameter type as the registry artifact records it: its
/// name and the bare source of its regexp.
final class ParameterTypeDef {
  const ParameterTypeDef(this.name, this.regexp);
  final String name;
  final String regexp;
}

final class Registry {
  const Registry({
    required this.steps,
    required this.parameterTypes,
    required this.formats,
    required this.parameterTypeDefs,
    this.comparators = const [],
  });
  final List<StepRegistration> steps;

  /// The project's comparators (ADR 0023), in registration order.
  final List<ComparatorRegistration> comparators;

  /// The cucumber-expressions registry. It is mutated in place by
  /// [defineParameterType] and shared across every step compilation.
  final ParameterTypeRegistry parameterTypes;

  /// Per parameter-type display formatters, keyed by type name.
  final Map<String, ParameterFormat> formats;

  /// The author-defined parameter types, in definition order.
  final List<ParameterTypeDef> parameterTypeDefs;
}

/// Markdown emphasis, as a built-in {emph} parameter type. Ordered
/// longest-delimiter-first; each branch captures the inner text in its own
/// group, so only the outermost delimiter pair is stripped.
const emphRegexp =
    r'\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_';

Registry createRegistry() {
  final parameterTypes =
      ParameterTypeRegistry()..defineParameterType(
        ParameterType<Object?>(
          'emph',
          emphRegexp,
          null,
          // Exactly one alternation branch matches, so exactly one group is set.
          (groups) => groups.firstWhere((g) => g != null, orElse: () => ''),
          useForSnippets: false,
        ),
      );
  return Registry(
    steps: const [],
    parameterTypes: parameterTypes,
    // cucumber-expressions' own types write a value the way the oath does, so
    // a mismatch on one can be accepted (ADR 0024).
    formats: {
      'int': renderCellValue,
      'float': renderCellValue,
      'word': renderCellValue,
      'string': formatString,
      'emph': (value) => '*$value*',
    },
    parameterTypeDefs: const [],
  );
}

Registry addStep(
  Registry registry, {
  required String expression,
  required String expressionSourceFile,
  required int expressionSourceLine,
  required StepHandler handler,
  required StepKind kind,
}) {
  for (final s in registry.steps) {
    if (s.expression == expression) {
      throw RegistryError(
        'duplicate step definition for "$expression" at '
        '${s.expressionSourceFile}:${s.expressionSourceLine} and '
        '$expressionSourceFile:$expressionSourceLine',
      );
    }
  }
  final CompiledExpression compiled;
  try {
    compiled = CompiledExpression(expression, registry.parameterTypes);
  } on UndefinedParameterTypeException catch (e) {
    throw RegistryError(
      'Undefined parameter type {${e.undefinedParameterTypeName}} in step "$expression" '
      'at $expressionSourceFile:$expressionSourceLine: no step file declares it',
    );
  } on CucumberExpressionException catch (e) {
    throw RegistryError('$expressionSourceFile:$expressionSourceLine: $e');
  }
  final next = StepRegistration(
    expression: expression,
    expressionSourceFile: expressionSourceFile,
    expressionSourceLine: expressionSourceLine,
    handler: handler,
    kind: kind,
    compiled: compiled,
    scan: stepScan(compiled),
  );
  return Registry(
    steps: [...registry.steps, next],
    parameterTypes: registry.parameterTypes,
    formats: registry.formats,
    parameterTypeDefs: registry.parameterTypeDefs,
    comparators: registry.comparators,
  );
}

/// Whether [name] is taken by a built-in parameter type: one of the expression
/// library's own (`{int}`, `{word}`, `{string}`, …) or Varar's `{emph}`.
///
/// The library's registry offers no lookup by name, so ask it the only way it
/// answers: an expression that is just `{name}` compiles against a freshly
/// seeded registry exactly when the name is already defined there.
bool isBuiltinParameterType(String name) {
  try {
    CompiledExpression('{$name}', createRegistry().parameterTypes);
    return true;
  } on CucumberExpressionException {
    return false;
  }
}

/// A parameter type as a step file declared it: the type, plus where.
final class ParameterTypeDefinition {
  const ParameterTypeDefinition({
    required this.name,
    required this.regexp,
    this.parse,
    this.format,
    this.sourceFile,
    this.sourceLine,
  });
  final String name;

  /// A [RegExp] or its source.
  final Object regexp;
  final Object? Function(List<String?> groups)? parse;
  final ParameterFormat? format;
  final String? sourceFile;
  final int? sourceLine;

  /// Where it was declared, as error messages print it.
  String get at => sourceFile == null ? '<unknown>' : '$sourceFile:${sourceLine ?? 0}';
}

/// A step as a step file declared it, before its expression is compiled.
final class StepDefinition {
  const StepDefinition({
    required this.expression,
    required this.expressionSourceFile,
    required this.expressionSourceLine,
    required this.handler,
    required this.kind,
  });
  final String expression;
  final String expressionSourceFile;
  final int expressionSourceLine;
  final StepHandler handler;
  final StepKind kind;
}

/// Build a registry from everything a project's step files declared.
///
/// Parameter types are defined FIRST, then every step is compiled against all
/// of them, so a type is usable by any step whatever order the files loaded in
/// — the cross-port contract conformance bundle 29 pins. [addStep] and
/// [defineParameterType] are the order-dependent folds this is made of.
///
/// A project has one set of parameter types, so three declarations are a
/// [RegistryError] here rather than a surprise later (worded as
/// `conformance/registry` pins): a name declared twice, a name that redeclares
/// a built-in, and a step naming a type nobody declared. Parameter-type errors
/// are reported before step errors.
///
/// Comparators (ADR 0023) are keyed by media type the same way: one per media
/// type for the whole project. Their errors come after the parameter types'
/// and before the steps'.
Registry buildRegistry({
  required Iterable<ParameterTypeDefinition> parameterTypes,
  required Iterable<StepDefinition> steps,
  Iterable<ComparatorRegistration> comparators = const [],
}) {
  var registry = createRegistry();
  final declared = <String, ParameterTypeDefinition>{};
  for (final type in parameterTypes) {
    final earlier = declared[type.name];
    if (earlier != null) {
      throw RegistryError(
        'duplicate parameter type {${type.name}} at ${earlier.at} and ${type.at}: '
        'a parameter type is declared once for the whole project',
      );
    }
    if (isBuiltinParameterType(type.name)) {
      throw RegistryError(
        'parameter type {${type.name}} at ${type.at} redeclares a built-in parameter type',
      );
    }
    declared[type.name] = type;
    registry = defineParameterType(
      registry,
      name: type.name,
      regexp: type.regexp,
      parse: type.parse,
      format: type.format,
    );
  }
  final registered = <ComparatorRegistration>[];
  for (final comparator in comparators) {
    final where = comparator.at ?? '<unknown>';
    if (!isMediaTypePattern(comparator.mediaType)) {
      throw RegistryError(
        'comparator for "${comparator.mediaType}" at $where: '
        'a comparator is registered for a media type (image/png) or a whole type (image/*)',
      );
    }
    for (final earlier in registered) {
      if (earlier.mediaType == comparator.mediaType) {
        throw RegistryError(
          'duplicate comparator for ${comparator.mediaType} at ${earlier.at ?? '<unknown>'} '
          'and $where: a media type has one comparator for the whole project',
        );
      }
    }
    registered.add(comparator);
  }
  registry = Registry(
    steps: registry.steps,
    parameterTypes: registry.parameterTypes,
    formats: registry.formats,
    parameterTypeDefs: registry.parameterTypeDefs,
    comparators: List.unmodifiable(registered),
  );
  for (final step in steps) {
    registry = addStep(
      registry,
      expression: step.expression,
      expressionSourceFile: step.expressionSourceFile,
      expressionSourceLine: step.expressionSourceLine,
      handler: step.handler,
      kind: step.kind,
    );
  }
  return registry;
}

/// Define a custom parameter type. `regexp` is a [RegExp] or its source.
/// `parse` receives the regexp's capture groups (or the whole match when it
/// has none) and defaults to the matched text. `format` is its inverse, used
/// only to display the actual side of a mismatch.
Registry defineParameterType(
  Registry registry, {
  required String name,
  required Object regexp,
  Object? Function(List<String?> groups)? parse,
  ParameterFormat? format,
  bool useForSnippets = true,
  bool preferForRegexpMatch = false,
}) {
  final source = regexp is RegExp ? regexp.pattern : regexp as String;
  try {
    registry.parameterTypes.defineParameterType(
      ParameterType<Object?>(
        name,
        regexp,
        null,
        parse ?? (groups) => groups.first,
        useForSnippets: useForSnippets,
        preferForRegexpMatch: preferForRegexpMatch,
      ),
    );
  } on CucumberExpressionException catch (e) {
    throw RegistryError('parameter type "$name": $e');
  }
  return Registry(
    steps: registry.steps,
    parameterTypes: registry.parameterTypes,
    formats: format == null ? registry.formats : {...registry.formats, name: format},
    parameterTypeDefs: [...registry.parameterTypeDefs, ParameterTypeDef(name, source)],
    comparators: registry.comparators,
  );
}
