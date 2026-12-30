package dev.varar;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.varar.core.Ast;
import dev.varar.core.Conformance;
import dev.varar.core.Diagnostics;
import dev.varar.core.JsonValue;
import dev.varar.core.Parse;
import dev.varar.core.Plan;
import dev.varar.core.Reference;
import dev.varar.core.Registry;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * The Milestone 2 conformance gate: for every bundle under the shared, language-neutral
 * {@code conformance/bundles/} corpus, loads that bundle's Java step-definition fixture
 * (see {@link #loadFixture}) — or fixtures, for a bundle with several step files — registers
 * each against a fresh {@link Steps}, merges them, projects the resulting {@link Registry} via {@link Conformance#toRegistryArtifact},
 * normalizes with {@link JsonValue#normalize(Object)}, and asserts deep equality with the parsed
 * {@code golden/registry.json}.
 *
 * <p>Port of the registry stage of {@code typescript/packages/varar/tests/
 * conformance.test.ts} and {@code python/packages/varar/tests/
 * test_conformance.py::test_registry_matches_golden}. This lives in the {@code var}
 * module (not {@code varar-core}'s {@code ConformanceTest}, which only covers the
 * var-doc stage from Task 10): the registry stage needs both {@code varar-core}'s
 * {@link Registry}/{@link Conformance} AND {@code var}'s own {@link Steps}/
 * {@link StepDefinitions} author API that every bundle's fixture is written against.
 * Wiring this into {@code varar-core} instead (a test-scoped dependency from
 * {@code varar-core} back onto {@code var}) was tried first and rejected — it creates a
 * real Maven reactor cycle ({@code varar-core[test] -> var -> varar-core[main]}),
 * confirmed empirically via {@code mvn -pl varar-core -am test-compile} failing with
 * "The projects in the reactor contain a cyclic reference". {@code var}'s test scope
 * already depends on {@code varar-core} (its own main dependency) with no such cycle.
 *
 * <p><b>Fixture-layout solution</b> (see {@code java/varar/pom.xml}'s {@code
 * build-helper-maven-plugin} config): every bundle directory under {@code
 * conformance/bundles/} (e.g. {@code 01-roman-numerals}) is not a valid Java package
 * segment (leading digit, hyphen), so each bundle's fixture file declares its own
 * valid package instead — {@code dev.varar.conformance.bundleNN} (zero-padded
 * two-digit bundle number) — while physically living alongside the bundle's existing
 * {@code *.steps.ts}/{@code *.steps.py}. Maven's compiler plugin does not require a
 * source file's directory to match its {@code package} declaration, only that the
 * directory be a configured source root; {@code build-helper-maven-plugin}'s
 * {@code add-test-source} goal adds {@code conformance/bundles} as exactly that kind
 * of additional root. The Java file name matches its public class name (a hard javac
 * requirement, unlike TS/Python): {@code <Stem>Steps.java}, where {@code <Stem>} is
 * the bundle's existing step-file stem PascalCased (e.g. {@code numerals.steps.ts} ->
 * {@code NumeralsSteps.java}).
 *
 * <p>Each bundle is a separately reported {@code @ParameterizedTest} case (not one loop
 * hiding failures behind the first mismatch), keyed by directory name.
 */
class ConformanceTest {

    // Maven runs tests with the module directory (java/varar/) as the working directory,
    // so the shared corpus — a sibling of java/, typescript/, python/ at the repo root —
    // is two levels up, same as varar-core's own ConformanceTest.
    private static final Path BUNDLES_DIR = Paths.get("..", "..", "conformance", "bundles");

    static Stream<Named<Path>> bundleDirs() throws IOException {
        assertTrue(
                Files.isDirectory(BUNDLES_DIR), () -> "Expected conformance corpus at " + BUNDLES_DIR.toAbsolutePath());
        try (Stream<Path> entries = Files.list(BUNDLES_DIR)) {
            return entries
                    .filter(Files::isDirectory)
                    .filter(dir -> !inexpressibleInJava(dir))
                    .sorted()
                    .map(dir -> Named.of(dir.getFileName().toString(), dir))
                    .toList()
                    .stream();
        }
    }

    /**
     * A bundle whose case Java cannot express — one that would not compile — says so in its
     * {@code bundle.json} ({@code inexpressible.java}, #172), and is skipped here. The TypeScript
     * language-coverage gate fails any other bundle that lacks a Java fixture, so this skip is
     * never silent.
     */
    static boolean inexpressibleInJava(Path bundle) {
        Path manifest = bundle.resolve("bundle.json");
        if (!Files.exists(manifest)) return false;
        try {
            return JsonValue.parse(Files.readString(manifest, StandardCharsets.UTF_8)) instanceof Map<?, ?> m
                    && m.get("inexpressible") instanceof Map<?, ?> inexpressible
                    && inexpressible.containsKey("java");
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }

    /**
     * A bundle is one oath ({@code example.md}) plus, for a bundle that exercises reference blocks
     * (ADR 0016), the other oaths it links to — every other {@code .md} in the bundle directory.
     * They are parsed under their bare file names, so {@code ./shared.md} resolves the same way in
     * every port.
     */
    private static List<Ast.Doc> bundleDocs(Path bundle) throws IOException {
        try (var files = Files.list(bundle)) {
            List<Path> paths = files.filter(p -> p.getFileName().toString().endsWith(".md"))
                    .sorted()
                    .toList();
            List<Ast.Doc> docs = new java.util.ArrayList<>(paths.size());
            for (Path path : paths) {
                docs.add(Parse.parse(path.getFileName().toString(), Files.readString(path, StandardCharsets.UTF_8)));
            }
            return docs;
        }
    }

    /**
     * The bundle's {@code diagnostics.json}, when it has one: the level of each configurable
     * diagnostic, as varar.config.json's {@code diagnostics} gives it. No file, no levels — every
     * diagnostic has its default.
     */
    private static Map<String, Diagnostics.DiagnosticLevel> bundleLevels(Path bundle) throws IOException {
        Path file = bundle.resolve("diagnostics.json");
        if (!Files.exists(file)) return Map.of();
        return Conformance.diagnosticLevels(Files.readString(file, StandardCharsets.UTF_8));
    }

    private static Ast.Doc exampleDoc(List<Ast.Doc> docs) {
        return docs.stream()
                .filter(d -> d.path().equals("example.md"))
                .findFirst()
                .orElseThrow(() -> new IllegalStateException("bundle has no example.md"));
    }

    /**
     * Maps a bundle directory name to fresh instances of its Java step-definition
     * fixtures — one per step file, in step-file name order, the order every port loads a
     * bundle's step files in. A static switch (rather than reflective classloading by a
     * computed class name) keeps the bundle-to-fixture mapping explicit and
     * compiler-checked — every case is a real, statically resolved constructor call.
     */
    private static List<StepDefinitions<?>> loadFixture(String bundleName) {
        return switch (bundleName) {
            case "01-roman-numerals" -> List.of(new dev.varar.conformance.bundle01.NumeralsSteps());
            case "02-context-isolation" -> List.of(new dev.varar.conformance.bundle02.CounterSteps());
            case "03-expected-failure" -> List.of(new dev.varar.conformance.bundle03.DivisionSteps());
            case "04-tables-and-docstrings" -> List.of(new dev.varar.conformance.bundle04.EchoSteps());
            case "05-ambiguous-match" -> List.of(new dev.varar.conformance.bundle05.CukesSteps());
            case "06-doc-string-mismatch" -> List.of(new dev.varar.conformance.bundle06.EchoSteps());
            case "07-row-check-mismatch" -> List.of(new dev.varar.conformance.bundle07.ReportSteps());
            case "08-string-capture" -> List.of(new dev.varar.conformance.bundle08.GreetSteps());
            case "09-expected-message-mismatch" -> List.of(new dev.varar.conformance.bundle09.BoomSteps());
            case "10-error-fence-without-step" -> List.of(new dev.varar.conformance.bundle10.CukesSteps());
            case "11-emoji-offsets" -> List.of(new dev.varar.conformance.bundle11.GreetSteps());
            case "12-combining-marks" -> List.of(new dev.varar.conformance.bundle12.GreetSteps());
            case "13-custom-parameter-type" -> List.of(new dev.varar.conformance.bundle13.AirportsSteps());
            case "14-stateless-steps" -> List.of(new dev.varar.conformance.bundle14.SquaresSteps());
            case "15-custom-parameter-format" -> List.of(new dev.varar.conformance.bundle15.MoneySteps());
            case "16-stimulus-state-replacement" -> List.of(new dev.varar.conformance.bundle16.ReplaceSteps());
            case "17-unexpected-pass" -> List.of(new dev.varar.conformance.bundle17.QuietSteps());
            case "18-multi-table-example" -> List.of(new dev.varar.conformance.bundle18.BasketSteps());
            case "19-emphasis-parameter" -> List.of(new dev.varar.conformance.bundle19.MentionSteps());
            case "20-reference-splice" -> List.of(new dev.varar.conformance.bundle20.LibrarySteps());
            case "25-reference-param-mismatch" -> List.of(new dev.varar.conformance.bundle25.LibrarySteps());
            case "21-reference-consumed" -> List.of(new dev.varar.conformance.bundle21.LibrarySteps());
            case "23-reference-only-example" -> List.of(new dev.varar.conformance.bundle23.LibrarySteps());
            case "22-reference-ambiguous-anchor" -> List.of(new dev.varar.conformance.bundle22.LibrarySteps());
            case "24-matching-boundaries" -> List.of(new dev.varar.conformance.bundle24.BoundariesSteps());
            case "26-partial-table-records" -> List.of(new dev.varar.conformance.bundle26.MatchingSteps());
            case "27-stimulus-returns-nothing" -> List.of(new dev.varar.conformance.bundle27.NothingSteps());
            // Two step classes, in step-file name order (flights before places): the
            // first USES {airport}, the second DECLARES it.
            case "29-shared-parameter-type" ->
                List.of(
                        new dev.varar.conformance.bundle29.FlightsSteps(),
                        new dev.varar.conformance.bundle29.PlacesSteps());
            // Two step classes, in step-file name order (garden before house).
            case "31-state-release" ->
                List.of(
                        new dev.varar.conformance.bundle31.GardenSteps(),
                        new dev.varar.conformance.bundle31.HouseSteps());
            case "30-float-parameter" -> List.of(new dev.varar.conformance.bundle30.HalvesSteps());
            case "32-tag-comments" -> List.of(new dev.varar.conformance.bundle32.TotalSteps());
            case "33-oath-without-examples" -> List.of(new dev.varar.conformance.bundle33.TotalSteps());
            case "34-tagged-empty-oath" -> List.of(new dev.varar.conformance.bundle34.TotalSteps());
            case "35-soft-line-breaks" -> List.of(new dev.varar.conformance.bundle35.CoachSteps());
            case "36-example-without-sensor" -> List.of(new dev.varar.conformance.bundle36.TotalSteps());
            case "37-image-comparison" -> List.of(new dev.varar.conformance.bundle37.ShapesSteps());
            case "38-comparator-wildcard" -> List.of(new dev.varar.conformance.bundle38.ShapesSteps());
            case "39-replacement" -> List.of(new dev.varar.conformance.bundle39.ReplacementSteps());
            default -> throw new IllegalStateException("No Java step fixture registered for bundle " + bundleName);
        };
    }

    /**
     * Binds every fixture, then merges them into the bundle's one registry ({@link
     * Steps#merge}) — the same two steps the runner takes for a project's step classes.
     */
    private static Steps.Merged load(String bundleName) {
        return Steps.merge(loadFixture(bundleName).stream().map(Steps::bind).toList());
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("bundleDirs")
    void registryMatchesGolden(Path bundle) throws IOException {
        String bundleName = bundle.getFileName().toString();
        Registry registry = load(bundleName).registry();

        var artifact = Conformance.toRegistryArtifact(registry);
        Object actual = JsonValue.normalize(artifact);
        Object expected = JsonValue.normalize(JsonValue.parse(
                Files.readString(bundle.resolve("golden").resolve("registry.json"), StandardCharsets.UTF_8)));
        assertEquals(expected, actual, () -> bundle.getFileName() + "/registry.json mismatch");
    }

    /**
     * The Milestone 3 conformance gate: parses each bundle's {@code example.md}, builds its
     * {@link Registry} from its Java step-definition fixture (as {@link #registryMatchesGolden}
     * does), plans the two together via {@link Plan#plan}, projects the resulting {@link
     * Plan.ExecutionPlan} via {@link Conformance#toPlanArtifact}, and asserts byte-for-byte
     * equality with the committed {@code golden/plan.json}. Port of the plan stage of {@code
     * typescript/packages/varar/tests/conformance.test.ts} and {@code python/packages/varar/tests/
     * test_conformance.py::test_plan_matches_golden}.
     */
    @ParameterizedTest(name = "{0}")
    @MethodSource("bundleDirs")
    void planMatchesGolden(Path bundle) throws IOException {
        String bundleName = bundle.getFileName().toString();
        Registry registry = load(bundleName).registry();

        List<Ast.Doc> docs = bundleDocs(bundle);
        Ast.Doc doc = exampleDoc(docs);
        Plan.ExecutionPlan plan = Plan.plan(doc, registry, Reference.buildWorkspace(docs), bundleLevels(bundle));

        var artifact = Conformance.toPlanArtifact(plan);
        Object actual = JsonValue.normalize(artifact);
        Object expected = JsonValue.normalize(JsonValue.parse(
                Files.readString(bundle.resolve("golden").resolve("plan.json"), StandardCharsets.UTF_8)));
        assertEquals(expected, actual, () -> bundle.getFileName() + "/plan.json mismatch");
    }

    /**
     * The Milestone 4 conformance gate — the final one: parses each bundle's {@code
     * example.md}, builds its {@link Registry} and per-step-file initial states from its Java
     * step-definition fixtures (as {@link #planMatchesGolden} does, plus {@link
     * Steps.Merged#contexts()}), runs the whole plan via {@link
     * Conformance#runConformance}, and asserts byte-for-byte equality of the {@code trace}
     * artifact with the committed {@code golden/trace.json}. Port of the trace stage of {@code
     * typescript/packages/varar/tests/conformance.test.ts} and {@code python/packages/varar/tests/
     * test_conformance.py::test_trace_matches_golden}.
     *
     * <p>Kept as its own separately reported stage (mirroring the Python port and this class's
     * own {@code registryMatchesGolden}/{@code planMatchesGolden} precedent) rather than folding
     * all four artifacts into one combined assertion (TS's approach): a trace mismatch is then
     * never masked by an earlier var-doc/registry/plan pass, and this task doesn't need to
     * restructure two already-working, well-documented tests to land the final stage.
     */
    @ParameterizedTest(name = "{0}")
    @MethodSource("bundleDirs")
    void traceMatchesGolden(Path bundle) throws IOException {
        String bundleName = bundle.getFileName().toString();
        Steps.Merged merged = load(bundleName);
        Registry registry = merged.registry();

        List<Ast.Doc> docs = bundleDocs(bundle);
        Ast.Doc doc = exampleDoc(docs);

        Conformance.BundleArtifacts artifacts = Conformance.runConformance(
                doc, registry, merged.contexts(), Reference.buildWorkspace(docs), bundleLevels(bundle));

        Object actual = JsonValue.normalize(artifacts.trace());
        Object expected = JsonValue.normalize(JsonValue.parse(
                Files.readString(bundle.resolve("golden").resolve("trace.json"), StandardCharsets.UTF_8)));
        assertEquals(expected, actual, () -> bundle.getFileName() + "/trace.json mismatch");
    }
}
