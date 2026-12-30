import 'package:varar_core/varar_core.dart';

import 'run_context.dart';

/// The steps of one step file, bound to that file's per-example state.
///
/// `C` is the state every handler receives first. A `stimulus` evolves it by
/// RETURNING the complete next state (or nothing, to leave it unchanged); a
/// `sensor` only reads it. Declare a `Steps` as a top-level `final` and build
/// it with cascades:
///
/// ```dart
/// final counter = steps<Ctx>(() => (count: 0))
///   ..stimulus('I increment', (Ctx state) => (count: state.count + 1))
///   ..sensor('The count is {int}', (Ctx state) => state.count);
/// ```
///
/// Handlers are ordinary Dart closures. After the state come the expression's
/// parameters in order, then the trailing data table (`List<List<String>>`,
/// header row first), doc string (`String`) or image (`ImageReference`) if the
/// step has one. A handler
/// may declare fewer parameters than the step provides — the rest are dropped —
/// so a step that needs nothing can be written `() {}`.
final class Steps<C> {
  Steps._(this._factory, this._file);

  // `FutureOr<C> Function()` or `FutureOr<C> Function(RunContext)`, checked
  // by [steps].
  final Function? _factory;
  final String _file;
  final _entries = <_Entry>[];
  final _params = <_Param>[];
  final _comparators = <ComparatorRegistration>[];

  /// Define a step that drives the software: it arranges state or acts on it.
  /// Return the complete next state, or nothing to leave it unchanged.
  void stimulus(String expression, Function handler) =>
      _entries.add(_Entry(expression, handler, StepKind.stimulus, _callerLocation().$2));

  /// Define a step that observes. What it returns is compared against the
  /// Markdown: one value per slot (the expression's parameters, then the
  /// trailing table, doc string or image) — bare for one slot, a list for
  /// several.
  /// Throw to fail without a comparison.
  void sensor(String expression, Function handler) =>
      _entries.add(_Entry(expression, handler, StepKind.sensor, _callerLocation().$2));

  /// Define a custom parameter type, usable as `{name}` in any expression.
  ///
  /// [parse] turns the matched text into the handler's argument. It receives
  /// the regexp's capture groups (the whole match when it has none) as
  /// separate arguments; omitted, the argument is the matched text. [format]
  /// is its inverse — value → the document's notation — used only to display
  /// the actual side of a mismatch.
  void param(String name, Pattern regexp, [Function? parse, Function? format]) =>
      _params.add(_Param(name, regexp, parse, format, _callerLocation()));

  /// Register [compare] as the project's comparator for [mediaType] —
  /// `image/png`, or a whole type, `image/*` (ADR 0023).
  ///
  /// Varar compares no images itself. When an image follows a sensor in an
  /// oath, the comparator for the image's media type is called with the image
  /// the oath points at and whatever the sensor returned for it, untouched. It
  /// does all the reading, and answers null when the two are the same image,
  /// or an [ImageMismatch] when they are not. Throwing fails the step.
  ///
  /// A media type has one comparator for the whole project, whichever step
  /// file registers it; the exact type wins over the whole type.
  void comparator(String mediaType, Comparator compare) {
    final (file, line) = _callerLocation();
    _comparators.add(
      ComparatorRegistration(
        mediaType: mediaType,
        compare: compare,
        sourceFile: file,
        sourceLine: line,
      ),
    );
  }

  // The core calls every handler as (state, args). The author wrote a plain
  // closure, so apply it to as many leading arguments as it declares. A method
  // rather than an extension: `C` must be the type this object was created
  // with, not the static type of whatever variable holds it.
  StepHandler _adapt(_Entry e) => (state, args) async {
    final returned = await _apply(e.handler, [state, ...args], 'step "${e.expression}"');
    // A stimulus REPLACES state, so anything it returns must be one.
    if (e.kind == StepKind.stimulus && returned != null && returned is! C) {
      throw ReturnShapeError(
        'a stimulus must return the complete next state, or nothing to leave it unchanged',
      );
    }
    return returned;
  };
}

/// Start a step file. [factory] creates the state each example starts from;
/// leave it out when the steps are pure and need none.
///
/// The factory takes no argument, or the example's [RunContext]. A factory
/// that acquires something registers its release with `run.use` (ADR 0021),
/// and Varar releases it when the example ends, whatever happened:
///
/// ```dart
/// final library = steps<Ctx>((RunContext run) async {
///   final server = run.use(await Server.start(), (s) => s.stop());
///   return (server: server, fee: 0);
/// });
/// ```
///
/// Call it once per file — the state belongs to the file, and steps in
/// different files never see each other's.
Steps<C> steps<C>([Function? factory]) {
  // Only the parameters are checked: the factory is a plain `Function`, so its
  // return type was inferred without `C` as context, and a literal can be
  // narrower than `C` while every value it makes is a `C`.
  if (factory != null && factory is! Function() && factory is! Function(RunContext)) {
    throw ArgumentError.value(
      factory,
      'factory',
      'a state factory takes no argument, or the RunContext',
    );
  }
  return Steps<C>._(factory, _callerLocation().$1);
}

final class _Entry {
  _Entry(this.expression, this.handler, this.kind, this.line);
  final String expression;
  final Function handler;
  final StepKind kind;
  final int line;
}

final class _Param {
  _Param(this.name, this.regexp, this.parse, this.format, this.location);
  final String name;
  final Pattern regexp;
  final Function? parse;
  final Function? format;

  /// Where it was declared (file, line) — only so a duplicate-name or
  /// built-in-name error can point at the declaration(s).
  final (String, int) location;

  // The author's plain closures, adapted to what the core calls.
  ParameterTypeDefinition get definition {
    final parse = this.parse;
    final format = this.format;
    return ParameterTypeDefinition(
      name: name,
      regexp: regexp is RegExp ? regexp : regexp.toString(),
      parse: parse == null ? null : (groups) => _apply(parse, groups, 'parameter type "$name"'),
      format: format == null ? null : (value) => '${Function.apply(format, [value])}',
      sourceFile: location.$1,
      sourceLine: location.$2,
    );
  }
}

/// A registry built from a project's step files, the factory that hands each
/// of them its fresh state, and the release of what that factory acquired
/// (ADR 0021). Opaque to adapters: they pass them on to the core.
final class LoadedSteps {
  const LoadedSteps(this.registry, this.createContext, this.releaseContext);
  final Registry registry;
  final CreateContext createContext;
  final ReleaseContext releaseContext;
}

/// Build the registry for a run from every step file's [Steps]. [group] is the
/// group picked for the run (ADR 0020); every factory receives it on its run
/// context.
LoadedSteps loadSteps(Iterable<Steps<Object?>> all, {String? group}) {
  final byFile = <String, Steps<Object?>>{};
  for (final s in all) {
    final other = byFile[s._file];
    if (other != null && !identical(other, s)) {
      throw RegistryError('steps() called more than once in ${s._file}');
    }
    byFile[s._file] = s;
  }
  // Only collect: the pure core's buildRegistry defines every parameter type
  // before it compiles any step — a step may use one that another file
  // defines — and refuses a name declared twice or taken by a built-in.
  final registry = buildRegistry(
    parameterTypes: [
      for (final s in byFile.values)
        for (final p in s._params) p.definition,
    ],
    steps: [
      for (final s in byFile.values)
        for (final e in s._entries)
          StepDefinition(
            expression: e.expression,
            expressionSourceFile: s._file,
            expressionSourceLine: e.line,
            handler: s._adapt(e),
            kind: e.kind,
          ),
    ],
    comparators: [for (final s in byFile.values) ...s._comparators],
  );
  // One run context per (example, step file): the scope tells one example's
  // run from another's, even when examples run concurrently.
  final runs = Expando<Map<String, ExampleRun>>();
  return LoadedSteps(
    registry,
    (file, scope) {
      final run = ExampleRun(group: group);
      (runs[scope] ??= {})[file] = run;
      return switch (byFile[file]?._factory) {
        null => null,
        final Function() f => f(),
        final Function f => Function.apply(f, [run.context]),
      };
    },
    (file, state, failure, scope) {
      final run = runs[scope]?[file];
      // The author sees what failed the example, not where it was caught.
      return run?.release(failure is StepFailure ? failure.error : failure) ?? const [];
    },
  );
}

// Whether a function can be called with exactly N positional arguments. A
// function type test is the only arity check Dart offers without mirrors.
final _accepts = <bool Function(Function)>[
  (f) => f is Function(),
  (f) => f is Function(Never),
  (f) => f is Function(Never, Never),
  (f) => f is Function(Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never, Never, Never, Never, Never),
  (f) => f is Function(Never, Never, Never, Never, Never, Never, Never, Never, Never, Never),
];

// Call `f` with the longest prefix of `available` it accepts.
dynamic _apply(Function f, List<Object?> available, String what) {
  final most = available.length < _accepts.length ? available.length : _accepts.length - 1;
  for (var n = most; n >= 0; n--) {
    if (_accepts[n](f)) return Function.apply(f, available.sublist(0, n));
  }
  throw ArgumentError(
    'the handler of $what declares more parameters than there are values for it '
    '(${available.length} available)',
  );
}

(String, int) _callerLocation() => callerLocationFromStack(StackTrace.current.toString());

final _frame = RegExp(r'\((.+?):(\d+)(?::\d+)?\)\s*$');

/// The first frame outside this library: the step file that called
/// `steps()` / `stimulus()` / `sensor()`, and the line it called from.
///
/// The top frame is this library's own, so the first frame naming a different
/// file is the author's. Exposed so it can be tested against literal stacks.
(String, int) callerLocationFromStack(String stack) {
  String? self;
  for (final line in stack.split('\n')) {
    final m = _frame.firstMatch(line);
    if (m == null) continue;
    final uri = m.group(1)!;
    self ??= uri;
    if (uri == self) continue;
    return (_toPath(uri), int.parse(m.group(2)!));
  }
  return ('<unknown>', 0);
}

// `file:///a/b.dart` reads better as a path; a `package:` URI stays as it is.
String _toPath(String uri) {
  if (!uri.startsWith('file:')) return uri;
  try {
    return Uri.parse(uri).toFilePath();
  } on Object {
    return uri;
  }
}
