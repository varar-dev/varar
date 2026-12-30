package dev.varar.core;

import io.cucumber.cucumberexpressions.CucumberExpressionParser;
import io.cucumber.cucumberexpressions.Node;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * Serializes {@link Ast} nodes into the plain {@code Map}/{@code List} wire-format
 * structures each conformance gate compares against a golden by content (see {@link JsonValue}) —
 * conformance corpus's deterministic JSON artifacts.
 *
 * <p>Port of the var-doc and registry portions of {@code typescript/packages/core/src/conformance.ts}'s
 * {@code toDocArtifact}/{@code toRegistryArtifact} (and the equivalent
 * {@code to_doc_artifact}/{@code to_registry_artifact} in the Python port). Field
 * names are camelCase and must match {@code conformance/bundles/*}/golden/*.json}
 * exactly; key ordering doesn't matter here ({@link LinkedHashMap} is used purely for
 * readability while debugging); key order carries no meaning in the comparison
 * itself.
 *
 * <p>This class covers all four conformance projections: var-doc, registry, plan (Tasks
 * 10/13/16), and — added here — the trace projection ({@link #toFailureArtifact}/{@link
 * #runConformance}, Task 19), closing the loop so every bundle can be checked against
 * all four goldens ({@code doc.json}, {@code registry.json}, {@code plan.json},
 * {@code trace.json}) byte-for-byte.
 */
public final class Conformance {

    private Conformance() {}

    /**
     * Projects a parsed {@link Ast.Doc} to the var-doc wire artifact: {@code
     * {path, examples, orphanAttachments, headings}}.
     */
    public static Map<String, Object> toDocArtifact(Ast.Doc doc) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("path", doc.path());
        out.put("examples", doc.examples().stream().map(Conformance::example).toList());
        out.put(
                "orphanAttachments",
                doc.orphanAttachments().stream().map(Conformance::attachment).toList());
        out.put("headings", doc.headings().stream().map(Conformance::heading).toList());
        // The tag comments and what each tags (ADR 0020). Pinned so a port that parses comments
        // but attaches tags differently goes red.
        out.put(
                "tagComments",
                doc.tagComments().stream().map(Conformance::tagComment).toList());
        return out;
    }

    /**
     * Projects a {@link Registry} to the registry wire artifact: {@code {steps:
     * [{expression, parameterTypeNames}], parameterTypes: [{name, regexp}]}}.
     *
     * <p>Port of {@code toRegistryArtifact} in {@code conformance.ts} (and
     * {@code to_registry_artifact} in the Python port). {@code parameterTypes} is
     * projected straight from {@link Registry#customParameterTypes()} — bundle 13
     * ({@code {airport}}) is the first to exercise {@code defineParameterType} (every
     * other bundle's {@code golden/registry.json} still has {@code parameterTypes: []},
     * since nothing registers a custom type there).
     */
    public static Map<String, Object> toRegistryArtifact(Registry registry) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("steps", registry.steps().stream().map(Conformance::step).toList());
        out.put(
                "parameterTypes",
                registry.customParameterTypes().stream()
                        .map(p -> {
                            Map<String, Object> pt = new LinkedHashMap<String, Object>();
                            pt.put("name", p.name());
                            pt.put("regexp", p.regexp());
                            return (Object) pt;
                        })
                        .toList());
        // The media types a comparator is registered for (ADR 0023), sorted. Absent when the
        // bundle registers none.
        if (!registry.comparators().isEmpty()) {
            out.put(
                    "comparators",
                    registry.comparators().stream()
                            .map(c -> (Object) c.mediaType())
                            .sorted()
                            .toList());
        }
        return out;
    }

    /**
     * Projects an {@link Plan.ExecutionPlan} to the plan wire artifact: {@code {examples,
     * diagnostics}}. Port of {@code toPlanArtifact} in {@code conformance.ts}.
     *
     * <p>Per example: {@code name}, {@code scopeStack}, {@code span}, {@code expectedOutcome}
     * (defaults to {@code "pass"}), {@code expectedErrorMessage} (omitted when absent), {@code
     * steps}. Per step: {@code text}, {@code matchSpan}, {@code paramSpans}, {@code
     * matchedExpression}, {@code args} (one {@code {value, parameterType}} per param span — {@code
     * value} is a direct source substring at the param span's offsets, {@code parameterType} the
     * matched expression's parameter-type name at that position, {@code null} for a fixed-text
     * position), {@code dataTable}/{@code docString} (omitted when absent).
     *
     * <p>{@code docString}'s wire shape ({@code {content, contentType, span}}) is deliberately NOT
     * the body-block {@link Ast.Fence} shape ({@code {kind, span, info, body, bodySpan}}): {@code
     * content} = {@code fence.body()}, {@code contentType} = {@code fence.info()}, and — the
     * field-mapping trap confirmed against {@code conformance/bundles/04-tables-and-docstrings/
     * golden/plan.json} — {@code span} = {@code fence.bodySpan()} (the body-only range), NOT {@code
     * fence.span()} (the whole fence including the opening/closing {@code ```} delimiters). {@code
     * dataTable}'s wire shape, by contrast, IS identical to a body-block {@link Ast.Table} (checked
     * against {@code conformance/bundles/11-emoji-offsets/golden/plan.json}), so it reuses {@link
     * #table(Ast.Table)} directly.
     */
    public static Map<String, Object> toPlanArtifact(Plan.ExecutionPlan plan) {
        String source = plan.doc().source();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put(
                "examples",
                plan.examples().stream().map(ex -> plannedExample(source, ex)).toList());
        out.put(
                "diagnostics",
                plan.diagnostics().stream().map(Conformance::diagnostic).toList());
        return out;
    }

    /**
     * The typed return of {@link #runConformance}: all four projected wire artifacts for one
     * bundle. Java has no reason to repeat the untyped-{@code Map}-per-stage pattern the way
     * Python's {@code run_conformance} initially did (and later had to retrofit a {@code
     * BundleArtifacts} dataclass onto) — a typed record costs nothing extra here and is
     * available from the start.
     */
    public record BundleArtifacts(
            Map<String, Object> doc,
            Map<String, Object> registry,
            Map<String, Object> plan,
            Map<String, Object> trace) {}

    /**
     * Projects a caught step exception to the {@code FailureArtifact} wire shape — port of
     * {@code toFailureArtifact} in {@code conformance.ts}. {@code line} is the failing step's
     * own 1-based {@code matchSpan.startLine} in the {@code .md} and {@code anchor} is where
     * the failure points — the {@link FailureAnchor} rule (first failing cell span / doc
     * string body / the step's match span). Both are deterministic, language-agnostic source
     * positions (never scraped from a stack trace), so every port reproduces them
     * identically; pinning {@code anchor} in the goldens is what keeps each port's
     * editor-facing failure location (stack augmentation) from drifting.
     *
     * <p>Dispatch order mirrors {@code conformance.ts} exactly: {@link
     * CellDiff.CellMismatchException} (filtered to only the failing cells) &rarr; {@link
     * CellDiff.CellMismatchException} &rarr; {@link CellDiff.ReturnShapeException}
     * &rarr; {@link Execute.UnexpectedPassException} &rarr; anything else falls through to
     * {@code "thrown"}, which — confirmed against real goldens ({@code
     * conformance/bundles/03-expected-failure/golden/trace.json} and {@code
     * 09-expected-message-mismatch/golden/trace.json}) — carries no extra fields beyond
     * {@code kind}/{@code line}; TS's own fallback ({@code return { kind: 'thrown', line }})
     * likewise never adds the error's message/stack to the wire artifact.
     */
    public static Map<String, Object> toFailureArtifact(Throwable error, Span matchSpan) {
        int line = matchSpan.startLine();
        Map<String, Object> anchor = span(FailureAnchor.anchor(error, matchSpan));
        if (CellDiff.isCellMismatchException(error)) {
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("kind", "cell-mismatch");
            out.put("line", line);
            out.put("anchor", anchor);
            out.put("message", error.getMessage());
            List<Object> cells = new ArrayList<>();
            for (CellMismatch c : ((CellDiff.CellMismatchException) error).cells()) {
                cells.add(failureCell(c));
            }
            out.put("cells", cells);
            return out;
        }
        if (error instanceof CellDiff.ReturnShapeException)
            return kindLineAnchor("return-shape", line, anchor, error.getMessage());
        if (error instanceof Comparators.ComparatorException)
            return kindLineAnchor("comparator", line, anchor, error.getMessage());
        if (error instanceof Execute.UnexpectedPassException)
            return kindLineAnchor("unexpected-pass", line, anchor, error.getMessage());
        return kindLineAnchor("thrown", line, anchor, null);
    }

    private static Map<String, Object> failureCell(CellMismatch c) {
        Map<String, Object> cell = new LinkedHashMap<>();
        cell.put("label", c.label());
        cell.put("expected", c.expected().text());
        cell.put("actual", c.actual().text());
        cell.put("span", span(c.span()));
        if (c.replacement() != null) cell.put("replacement", c.replacement());
        // As in the run result (ADR 0023): the media type when the actual side is a file, and
        // how the two sides differ.
        Result.CellFailure wire = Failure.cellFailure(c);
        if (wire.mediaType() != null) cell.put("mediaType", wire.mediaType());
        if (wire.difference() != null) {
            Map<String, Object> difference = new LinkedHashMap<>();
            difference.put("summary", wire.difference().summary());
            if (wire.difference().path() != null) {
                difference.put("path", wire.difference().path());
                difference.put("mediaType", wire.difference().mediaType());
            }
            cell.put("difference", difference);
        }
        return cell;
    }

    private static Map<String, Object> kindLineAnchor(
            String kind, int line, Map<String, Object> anchor, String message) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", kind);
        out.put("line", line);
        out.put("anchor", anchor);
        if (message != null) out.put("message", message);
        return out;
    }

    /**
     * The top-level conformance orchestration for one bundle — port of {@code runConformance}
     * in {@code conformance.ts}. Builds the plan ({@link Plan#plan}), runs it ({@link
     * Execute#collectExamples}) while recording every {@link Execute.StepObservation} via an
     * {@link Execute.ExecutionObserver}, then projects all four wire artifacts into one {@link
     * BundleArtifacts}.
     *
     * <p><b>{@code contextFactory} is a single {@link Supplier}</b>, not (as in TS/Python) a
     * function keyed by step file: this is the form for a bundle with ONE step file, which
     * registers exactly one state type, so there is never more than one context factory to
     * dispatch to — this method just wraps {@code contextFactory} in a function that ignores
     * its argument. A bundle with several step files uses the {@code Function}-taking overload.
     *
     * <p>{@code contextFactory} is typed {@code Supplier<?>}, not {@code
     * Supplier<dev.varar.State>}: this package ({@code varar-core}) has zero compile-time
     * dependency on the {@code var} facade's {@code State} marker interface — the same
     * hexagonal boundary {@link Execute}'s own {@code createContext} port already respects by
     * returning plain {@code Object}.
     *
     * <p>Per-step outcome selection mirrors {@code conformance.ts} exactly: among the
     * observations recorded for a step's ordinal, prefer the first {@code "fail"}; otherwise
     * fall back to the last observation; a step with no observation at all (never reached,
     * because an earlier step in the same example already failed) is {@code "skipped"}. An
     * example's own top-level {@code outcome} is {@code "fail"} iff running it threw (including
     * the expected-failure inversion {@link Execute} already performs — a passing {@code error}-
     * fenced example does NOT throw, so its top-level outcome is {@code "pass"} even though one
     * of its steps is individually traced as {@code "fail"}; see {@code
     * conformance/bundles/03-expected-failure/golden/trace.json}).
     */
    public static BundleArtifacts runConformance(
            Ast.Doc doc, Registry registry, Supplier<?> contextFactory, Reference.OathWorkspace workspace) {
        return runConformance(doc, registry, (String file) -> contextFactory.get(), workspace);
    }

    /**
     * As {@link #runConformance(Ast.Doc, Registry, Supplier, Reference.OathWorkspace)}, for a
     * bundle with several step files: {@code createContext} is keyed by step file ({@link
     * Registry.StepRegistration#expressionSourceFile()}), exactly as {@link Execute.ExecutePorts}
     * declares it, so each file's steps run against that file's own state.
     */
    public static BundleArtifacts runConformance(
            Ast.Doc doc, Registry registry, Function<String, Object> createContext, Reference.OathWorkspace workspace) {
        return runConformance(
                doc, registry, new Execute.StateContexts((file, scope) -> createContext.apply(file), null), workspace);
    }

    /**
     * As {@link #runConformance(Ast.Doc, Registry, Function, Reference.OathWorkspace)}, with the
     * state's release as well (ADR 0021): {@code contexts} creates each example's state and
     * releases what it acquired. An example whose release raised errors carries them in the
     * trace as {@code releaseFailures}.
     */
    public static BundleArtifacts runConformance(
            Ast.Doc doc, Registry registry, Execute.StateContexts contexts, Reference.OathWorkspace workspace) {
        return runConformance(doc, registry, contexts, workspace, Map.of());
    }

    /**
     * Reads the text of a bundle's {@code diagnostics.json}: an object mapping a configurable
     * diagnostic's code to its level, the same shape as varar.config.json's {@code diagnostics}.
     * A bundle with no such file has no levels — pass {@code Map.of()}.
     */
    public static Map<String, Diagnostics.DiagnosticLevel> diagnosticLevels(String json) {
        if (!(JsonValue.parse(json) instanceof Map<?, ?> raw)) {
            throw new IllegalArgumentException("diagnostics.json must be an object");
        }
        Map<String, Diagnostics.DiagnosticLevel> levels = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : raw.entrySet()) {
            Diagnostics.DiagnosticLevel level = Diagnostics.DiagnosticLevel.fromWire(entry.getValue());
            if (level == null || !Diagnostics.DEFAULT_DIAGNOSTIC_LEVELS.containsKey(entry.getKey())) {
                throw new IllegalArgumentException("diagnostics.json: unknown code or level: " + entry);
            }
            levels.put((String) entry.getKey(), level);
        }
        return levels;
    }

    /**
     * As {@link #runConformance(Ast.Doc, Registry, Execute.StateContexts, Reference.OathWorkspace)},
     * with the bundle's {@code diagnostics.json} when it has one: the level of each configurable
     * diagnostic, as varar.config.json's {@code diagnostics} gives it.
     */
    public static BundleArtifacts runConformance(
            Ast.Doc doc,
            Registry registry,
            Execute.StateContexts contexts,
            Reference.OathWorkspace workspace,
            Map<String, Diagnostics.DiagnosticLevel> levels) {
        Plan.ExecutionPlan execution = Plan.plan(doc, registry, workspace, levels);

        Map<Integer, List<Execute.StepObservation>> observed = new HashMap<>();
        Execute.ExecutePorts ports = Execute.ExecutePorts.of(
                diagnostic -> {}, // diagnostics are already captured in the plan artifact
                contexts,
                observation -> observed.computeIfAbsent(observation.exampleIndex(), k -> new ArrayList<>())
                        .add(observation));

        List<Execute.QueuedExample> queue = Execute.collectExamples(execution, ports);

        List<Object> traceExamples = new ArrayList<>(queue.size());
        for (int k = 0; k < queue.size(); k++) {
            Execute.QueuedExample queued = queue.get(k);
            String outcome = "pass";
            List<Throwable> released = List.of();
            try {
                queued.run().run();
            } catch (Throwable t) {
                outcome = "fail";
                released = Release.releaseFailures(t);
            }

            Plan.PlannedExample planned = execution.examples().get(k);
            List<Execute.StepObservation> obs = observed.getOrDefault(k, List.of());

            List<Object> steps = new ArrayList<>(planned.steps().size());
            for (int i = 0; i < planned.steps().size(); i++) {
                Plan.PlannedStep step = planned.steps().get(i);
                int ordinal = i + 1;

                // Prefer the first "fail" observation for this ordinal; else the last
                // observation seen; else null (never observed -> "skipped").
                Execute.StepObservation chosen = null;
                for (Execute.StepObservation o : obs) {
                    if (o.ordinal() != ordinal) continue;
                    chosen = o;
                    if ("fail".equals(o.outcome())) break;
                }
                String stepOutcome = chosen != null ? chosen.outcome() : "skipped";

                Map<String, Object> contextKey = new LinkedHashMap<>();
                contextKey.put("exampleName", queued.name());
                contextKey.put("stepFile", fileStem(step.stepDef().expressionSourceFile()));

                Map<String, Object> stepTrace = new LinkedHashMap<>();
                stepTrace.put("exampleName", queued.name());
                stepTrace.put("ordinal", ordinal);
                stepTrace.put("stepText", step.text());
                stepTrace.put("matchedExpression", step.stepDef().expression());
                stepTrace.put("contextKey", contextKey);
                stepTrace.put("outcome", stepOutcome);
                if ("fail".equals(stepOutcome)) {
                    stepTrace.put(
                            "failure", toFailureArtifact(chosen != null ? chosen.error() : null, step.matchSpan()));
                }
                steps.add(stepTrace);
            }

            Map<String, Object> exampleTrace = new LinkedHashMap<>();
            exampleTrace.put("name", queued.name());
            exampleTrace.put("outcome", outcome);
            exampleTrace.put("steps", steps);
            if (!released.isEmpty()) {
                // A release error has no step, so its line is the example's first line in this
                // oath, as the run result has it: a step a reference block spliced in has its
                // line in another document. Unlike a step's "thrown", its message IS pinned.
                int firstLine = firstLine(planned);
                List<Object> releaseFailures = new ArrayList<>(released.size());
                for (Throwable e : released) {
                    Map<String, Object> rf = new LinkedHashMap<>();
                    rf.put("kind", "thrown");
                    rf.put("line", firstLine);
                    rf.put("message", Release.messageOf(e));
                    releaseFailures.add(rf);
                }
                exampleTrace.put("releaseFailures", releaseFailures);
            }
            traceExamples.add(exampleTrace);
        }

        Map<String, Object> trace = new LinkedHashMap<>();
        trace.put("examples", traceExamples);

        return new BundleArtifacts(toDocArtifact(doc), toRegistryArtifact(registry), toPlanArtifact(execution), trace);
    }

    /** The example's first line in this oath: its first step not spliced in from another. */
    private static int firstLine(Plan.PlannedExample planned) {
        for (Plan.PlannedStep step : planned.steps()) {
            if (step.docPath() == null) return step.matchSpan().startLine();
        }
        return planned.steps().isEmpty()
                ? 0
                : planned.steps().get(0).matchSpan().startLine();
    }

    /**
     * Recovers the cross-language-shared step-file "stem" (e.g. {@code "numerals.steps"}) used
     * for {@code contextKey.stepFile} in the trace artifact. TS/Python's {@code fileStem} strips
     * only the file's last extension — their step files are literally named {@code
     * numerals.steps.ts}/{@code numerals.steps.py}, so stripping just {@code .ts}/{@code .py}
     * already leaves the shared {@code numerals.steps} stem. Java's step-file naming convention
     * (Task 13's report) is structurally different — {@code <Stem>Steps.java} (PascalCase, e.g.
     * {@code NumeralsSteps.java}), not {@code numerals.steps.java} — so reproducing the exact same
     * shared stem the golden files were generated from (the goldens are ONE corpus, shared across
     * every language's fixture for a given bundle — see the {@code adding-a-language-port} skill's
     * "Step-def files referenced by stem" rule) needs the inverse of the Java convention: strip
     * the {@code .java} extension, strip a trailing {@code Steps} suffix if present, decapitalize
     * the remaining leading letter, and re-append the shared {@code .steps} suffix. Confirmed
     * against Task 13's own per-bundle stem table (e.g. {@code NumeralsSteps.java} &rarr; {@code
     * numerals.steps}, {@code CounterSteps.java} &rarr; {@code counter.steps}, ...,{@code
     * BoomSteps.java} &rarr; {@code boom.steps}). Falls back to plain extension-stripping
     * (matching TS/Python's rule) for any file that doesn't follow the {@code <Stem>Steps.java}
     * convention.
     */
    private static String fileStem(String path) {
        int slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        String base = slash >= 0 ? path.substring(slash + 1) : path;
        int dot = base.lastIndexOf('.');
        String noExt = dot > 0 ? base.substring(0, dot) : base;
        if (noExt.length() > "Steps".length() && noExt.endsWith("Steps")) {
            String stem = noExt.substring(0, noExt.length() - "Steps".length());
            return Character.toLowerCase(stem.charAt(0)) + stem.substring(1) + ".steps";
        }
        return noExt;
    }

    private static Map<String, Object> plannedExample(String source, Plan.PlannedExample ex) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("name", ex.name());
        out.put("key", ex.key());
        out.put("scopeStack", List.copyOf(ex.scopeStack()));
        out.put("span", span(ex.span()));
        out.put("tags", List.copyOf(ex.tags()));
        out.put("expectedOutcome", ex.expectedOutcome() != null ? ex.expectedOutcome() : "pass");
        if (ex.expectedErrorMessage() != null) {
            out.put("expectedErrorMessage", ex.expectedErrorMessage());
        }
        out.put("steps", ex.steps().stream().map(s -> plannedStep(source, s)).toList());
        return out;
    }

    private static Map<String, Object> plannedStep(String source, Plan.PlannedStep step) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("text", step.text());
        out.put("matchSpan", span(step.matchSpan()));
        out.put("paramSpans", step.paramSpans().stream().map(Conformance::span).toList());
        out.put("matchedExpression", step.stepDef().expression());

        List<String> paramNames = parameterTypeNames(step.stepDef().expression());
        List<Object> args = new ArrayList<>(step.paramTexts().size());
        for (int i = 0; i < step.paramTexts().size(); i++) {
            Map<String, Object> arg = new LinkedHashMap<>();
            arg.put("value", step.paramTexts().get(i));
            arg.put("parameterType", i < paramNames.size() ? paramNames.get(i) : null);
            args.add(arg);
        }
        out.put("args", args);

        // Present only on a step a reference block spliced in from another oath (ADR 0016): the
        // document its spans belong to.
        if (step.docPath() != null) out.put("docPath", step.docPath());
        if (step.dataTable() != null) out.put("dataTable", table(step.dataTable()));
        if (step.docString() != null) out.put("docString", docString(step.docString()));
        if (step.image() != null) out.put("image", plannedImage(step.image()));
        return out;
    }

    /**
     * The {@code docString} attachment's wire shape ({@code {content, contentType, span}}) —
     * NOT the same as a body-block {@link Ast.Fence} (see {@link #toPlanArtifact}'s javadoc for
     * the field-mapping trap this deliberately avoids).
     */
    private static Map<String, Object> docString(Ast.Fence f) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("content", f.body());
        out.put("contentType", f.info());
        out.put("span", span(f.bodySpan()));
        return out;
    }

    private static Map<String, Object> diagnostic(Diagnostics.Diagnostic d) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("code", diagnosticCode(d.code()));
        out.put("severity", d.severity().name().toLowerCase(java.util.Locale.ROOT));
        out.put("span", span(d.span()));
        return out;
    }

    /** Maps the closed {@link Diagnostics.DiagnosticCode} enum to TS's kebab-case wire strings. */
    private static String diagnosticCode(Diagnostics.DiagnosticCode code) {
        return switch (code) {
            case AMBIGUOUS_MATCH -> "ambiguous-match";
            case REFERENCE_NOT_FOUND -> "reference-not-found";
            case REFERENCE_EMPTY -> "reference-empty";
            case REFERENCE_CYCLE -> "reference-cycle";
            case AMBIGUOUS_ANCHOR -> "ambiguous-anchor";
            case TAG_ATTACHES_TO_NOTHING -> "tag-attaches-to-nothing";
            case TAG_MERGES_INTO_EXAMPLE -> "tag-merges-into-example";
            case OATH_WITHOUT_EXAMPLES -> "oath-without-examples";
            case EXAMPLE_WITHOUT_SENSOR -> Diagnostics.EXAMPLE_WITHOUT_SENSOR;
            case ERROR_FENCE_WITHOUT_STEP -> "error-fence-without-step";
            case DRIFT -> "drift";
        };
    }

    private static Map<String, Object> step(Registry.StepRegistration s) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("expression", s.expression());
        out.put("parameterTypeNames", parameterTypeNames(s.expression()));
        return out;
    }

    /**
     * Parameter-type names in source order, read from the expression's parsed AST
     * (authoritative). A naive {@code {...}} regex miscounts on escaped braces
     * ({@code \{}/{@code \}}), which are literal text, not parameters. Cucumber
     * rejects parameters inside optionals/alternation, so they only appear at the
     * top level, but this recurses defensively, mirroring {@code conformance.ts}'s
     * {@code parameterTypeNames}.
     *
     * <p>Java's {@code CucumberExpression} (unlike the TS/Python libraries) does not
     * expose its parsed AST or parameter-type list publicly — confirmed via {@code
     * javap -p}, no {@code getAst()}/{@code getParameterTypes()} escape the class.
     * This re-parses {@code source} with the library's own public {@link
     * CucumberExpressionParser#parse(String)}, which is exactly what {@code
     * CucumberExpression}'s constructor does internally to build its regex —
     * reproducing an identical {@link Node} tree, empirically confirmed by dumping
     * it for an expression exercising nested parameters and an escaped brace (each
     * {@code PARAMETER_NODE} has exactly one {@code TEXT_NODE} child holding the
     * name, and {@code \{escaped\}} parses as a single literal {@code TEXT_NODE},
     * never a parameter). {@link Node#text()} recurses the same way internally but
     * is package-private; {@link #nodeText} reimplements it against the class's
     * public surface ({@link Node#token()}/{@link Node#nodes()}) instead of
     * reflecting into the library.
     */
    static List<String> parameterTypeNames(String source) {
        Node ast = new CucumberExpressionParser().parse(source);
        List<String> names = new ArrayList<>();
        collectParameterNames(ast, names);
        return names;
    }

    private static void collectParameterNames(Node node, List<String> names) {
        if (node.type() == Node.Type.PARAMETER_NODE) {
            names.add(nodeText(node));
            return;
        }
        List<Node> children = node.nodes();
        if (children != null) {
            for (Node child : children) collectParameterNames(child, names);
        }
    }

    /** Reimplements {@code Node#text()} (package-private in the library) publicly. */
    private static String nodeText(Node node) {
        String token = node.token();
        if (token != null) return token;
        StringBuilder sb = new StringBuilder();
        List<Node> children = node.nodes();
        if (children != null) {
            for (Node child : children) sb.append(nodeText(child));
        }
        return sb.toString();
    }

    /** Dispatches on the sealed {@link Ast.Attachment} union (the orphan-attachment type). */
    private static Map<String, Object> attachment(Ast.Attachment attachment) {
        return switch (attachment) {
            case Ast.Table t -> table(t);
            case Ast.Fence f -> fence(f);
            case Ast.Image i -> image(i);
        };
    }

    private static Map<String, Object> image(Ast.Image image) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "image");
        out.put("span", span(image.span()));
        out.put("alt", image.alt());
        out.put("target", image.target());
        out.put("targetSpan", span(image.targetSpan()));
        if (image.title() != null) out.put("title", image.title());
        return out;
    }

    /** The planned image without its comparator, which is a function. */
    private static Map<String, Object> plannedImage(Plan.PlannedImage image) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("target", image.target());
        out.put("alt", image.alt());
        out.put("span", span(image.span()));
        if (image.path() != null) out.put("path", image.path());
        if (image.mediaType() != null) out.put("mediaType", image.mediaType());
        if (image.title() != null) out.put("title", image.title());
        return out;
    }

    private static Map<String, Object> example(Ast.Example example) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("scopeStack", List.copyOf(example.scopeStack()));
        out.put("span", span(example.span()));
        out.put("body", example.body().stream().map(Conformance::block).toList());
        out.put("precededByDelimiter", example.precededByDelimiter());
        out.put("tags", List.copyOf(example.tags()));
        return out;
    }

    private static Map<String, Object> tagComment(Ast.TagComment c) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("tags", List.copyOf(c.tags()));
        out.put("span", span(c.span()));
        out.put("target", c.target().name().toLowerCase(java.util.Locale.ROOT));
        // Present only when the comment tags an example: that candidate's index.
        if (c.example() != null) out.put("example", c.example());
        return out;
    }

    /** Dispatches on the sealed {@link Ast.Block} union — exhaustive, no default branch. */
    private static Map<String, Object> block(Ast.Block block) {
        return switch (block) {
            case Ast.Heading h -> heading(h);
            case Ast.Paragraph p -> paragraph(p);
            case Ast.ListItem l -> listItem(l);
            case Ast.Blockquote b -> blockquote(b);
            case Ast.Table t -> table(t);
            case Ast.Fence f -> fence(f);
            case Ast.Image i -> image(i);
            case Ast.ThematicBreak t -> thematicBreak(t);
            case Ast.Comment c -> comment(c);
        };
    }

    private static Map<String, Object> heading(Ast.Heading h) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "heading");
        out.put("level", h.level());
        out.put("text", h.text());
        out.put("span", span(h.span()));
        return out;
    }

    private static Map<String, Object> paragraph(Ast.Paragraph p) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "paragraph");
        out.put("text", p.text());
        out.put("span", span(p.span()));
        out.put("segmentMap", segmentMap(p.segmentMap()));
        return out;
    }

    private static Map<String, Object> listItem(Ast.ListItem l) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "list_item");
        out.put("text", l.text());
        out.put("span", span(l.span()));
        out.put("segmentMap", segmentMap(l.segmentMap()));
        out.put("ordered", l.ordered());
        out.put("markerSpan", span(l.markerSpan()));
        return out;
    }

    private static Map<String, Object> blockquote(Ast.Blockquote b) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "blockquote");
        out.put("text", b.text());
        out.put("span", span(b.span()));
        out.put("segmentMap", segmentMap(b.segmentMap()));
        return out;
    }

    private static Map<String, Object> table(Ast.Table t) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "table");
        out.put("span", span(t.span()));
        out.put("header", row(t.header()));
        out.put("rows", t.rows().stream().map(Conformance::row).toList());
        return out;
    }

    private static Map<String, Object> row(Ast.Row r) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("cells", List.copyOf(r.cells()));
        out.put("cellSpans", r.cellSpans().stream().map(Conformance::span).toList());
        out.put("span", span(r.span()));
        return out;
    }

    private static Map<String, Object> fence(Ast.Fence f) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "fence");
        out.put("span", span(f.span()));
        out.put("info", f.info());
        out.put("body", f.body());
        out.put("bodySpan", span(f.bodySpan()));
        return out;
    }

    private static Map<String, Object> thematicBreak(Ast.ThematicBreak t) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "thematic_break");
        out.put("span", span(t.span()));
        return out;
    }

    private static Map<String, Object> comment(Ast.Comment c) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("kind", "comment");
        out.put("text", c.text());
        out.put("span", span(c.span()));
        return out;
    }

    private static List<Object> segmentMap(List<Ast.SegmentOffset> segmentMap) {
        return segmentMap.stream().<Object>map(Conformance::segmentOffset).toList();
    }

    private static Map<String, Object> segmentOffset(Ast.SegmentOffset o) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("textOffset", o.textOffset());
        out.put("sourceOffset", o.sourceOffset());
        return out;
    }

    private static Map<String, Object> span(Span s) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("startOffset", s.startOffset());
        out.put("endOffset", s.endOffset());
        out.put("startLine", s.startLine());
        out.put("startCol", s.startCol());
        out.put("endLine", s.endLine());
        out.put("endCol", s.endCol());
        return out;
    }
}
