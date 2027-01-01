/// The pure Varar pipeline: Markdown → AST → plan → execution, plus the diffs,
/// drift detection and conformance projections every port shares. No
/// filesystem, no globals, no test framework — those live in `varar_runner`
/// and the adapters.
library;

export 'package:cucumber_expressions/cucumber_expressions.dart' show ParameterTypeRegistry;

export 'src/ast.dart';
export 'src/cell_diff.dart';
export 'src/comparator.dart';
export 'src/conformance.dart';
export 'src/deep_equal.dart';
export 'src/diagnostics.dart';
export 'src/doc_string_diff.dart';
export 'src/drift.dart';
export 'src/errors.dart';
export 'src/execute.dart';
export 'src/expression.dart' show CompiledExpression;
export 'src/failure.dart';
export 'src/failure_anchor.dart';
export 'src/hash.dart';
export 'src/matcher.dart';
export 'src/media_type.dart';
export 'src/param_diff.dart';
export 'src/parse.dart';
export 'src/plan.dart';
export 'src/ports.dart';
export 'src/reference.dart';
export 'src/release.dart';
export 'src/registry.dart';
export 'src/result.dart';
export 'src/scanner.dart';
export 'src/select.dart';
export 'src/sentences.dart';
export 'src/span.dart';
export 'src/step_index.dart';
export 'src/step_role.dart';
export 'src/structurer.dart';
export 'src/table_cells.dart' hide columnCount;
