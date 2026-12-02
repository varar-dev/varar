import 'dart:async';

import 'package:cucumber_expressions/cucumber_expressions.dart';

import 'errors.dart';
import 'expression.dart';
import 'step_index.dart';
import 'step_role.dart';

/// A step handler as the core calls it: the state, then the step's arguments
/// (the expression's captures, then a trailing data table or doc string).
typedef StepHandler = FutureOr<Object?> Function(Object? state, List<Object?> args);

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
  });
  final List<StepRegistration> steps;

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
    formats: {'emph': (value) => '*$value*'},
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
  );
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
  );
}
