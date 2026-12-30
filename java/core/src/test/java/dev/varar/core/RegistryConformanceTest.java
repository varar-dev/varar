package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * The registry conformance corpus ({@code conformance/registry/README.md}): what building a
 * registry from a project's declarations accepts and rejects, and the exact words every port says
 * about a rejection. Each case is built with the pure {@link Registry#build} — its {@code
 * parameterTypes} with an identity parse, then its {@code steps} with a handler that does nothing.
 * A {@code null} {@code error} must build; anything else must throw with exactly that message.
 */
class RegistryConformanceTest {

    // Maven runs tests with the module directory (java/core/) as the working directory.
    private static final Path CASES_DIR = Paths.get("..", "..", "conformance", "registry", "cases");

    private static final Object NOOP_HANDLER = (Runnable) () -> {};

    static Stream<Named<Path>> cases() throws IOException {
        assertTrue(Files.isDirectory(CASES_DIR), () -> "Expected registry corpus at " + CASES_DIR.toAbsolutePath());
        List<Named<Path>> cases;
        try (Stream<Path> entries = Files.list(CASES_DIR)) {
            cases = entries.filter(p -> p.getFileName().toString().endsWith(".json"))
                    .sorted()
                    .map(p -> Named.of(p.getFileName().toString(), p))
                    .toList();
        }
        // An empty corpus must fail, not pass by running nothing.
        assertFalse(cases.isEmpty(), () -> "No registry cases in " + CASES_DIR.toAbsolutePath());
        return cases.stream();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    void buildMatchesTheCase(Path caseFile) throws IOException {
        Map<?, ?> c = (Map<?, ?>) JsonValue.parse(Files.readString(caseFile, StandardCharsets.UTF_8));

        List<Registry.ParameterTypeDefinition> parameterTypes = ((List<?>) c.get("parameterTypes"))
                .stream()
                        .map(o -> (Map<?, ?>) o)
                        .map(t -> new Registry.ParameterTypeDefinition(
                                (String) t.get("name"),
                                Pattern.compile((String) t.get("regexp")),
                                groups -> groups[0],
                                null,
                                (String) t.get("sourceFile"),
                                ((Number) t.get("sourceLine")).intValue()))
                        .toList();
        List<Registry.StepDeclaration> steps = ((List<?>) c.get("steps"))
                .stream()
                        .map(o -> (Map<?, ?>) o)
                        .map(s -> new Registry.StepDeclaration(
                                (String) s.get("expression"),
                                (String) s.get("sourceFile"),
                                ((Number) s.get("sourceLine")).intValue(),
                                NOOP_HANDLER,
                                "sensor".equals(s.get("kind")) ? StepKind.SENSOR : StepKind.STIMULUS))
                        .toList();

        // Absent in the cases that are not about comparators (ADR 0023).
        List<Comparators.Registration> comparators = c.get("comparators") == null
                ? List.of()
                : ((List<?>) c.get("comparators"))
                        .stream()
                                .map(o -> (Map<?, ?>) o)
                                .map(m -> new Comparators.Registration(
                                        (String) m.get("mediaType"),
                                        (expected, returned) -> null,
                                        (String) m.get("sourceFile"),
                                        ((Number) m.get("sourceLine")).intValue()))
                                .toList();

        Object error = c.get("error");
        if (error == null) {
            assertDoesNotThrow(() -> Registry.build(parameterTypes, steps, comparators));
        } else {
            RuntimeException thrown =
                    assertThrows(RuntimeException.class, () -> Registry.build(parameterTypes, steps, comparators));
            assertEquals(error, thrown.getMessage());
        }
    }
}
