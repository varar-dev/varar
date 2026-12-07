package dev.varar.core;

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
import java.util.stream.Stream;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

/**
 * The selection conformance corpus ({@code conformance/selection/README.md}): the pure selectors of
 * ADR 0020. A {@code null} {@code error} must select exactly {@code selected} ({@code
 * oathPath<TAB>key}, in input order); anything else must throw with exactly that message.
 */
class SelectionConformanceTest {

    // Maven runs tests with the module directory (java/core/) as the working directory.
    private static final Path CASES_DIR = Paths.get("..", "..", "conformance", "selection", "cases");

    static Stream<Named<Path>> cases() throws IOException {
        assertTrue(Files.isDirectory(CASES_DIR), () -> "Expected selection corpus at " + CASES_DIR.toAbsolutePath());
        List<Named<Path>> cases;
        try (Stream<Path> entries = Files.list(CASES_DIR)) {
            cases = entries.filter(p -> p.getFileName().toString().endsWith(".json"))
                    .sorted()
                    .map(p -> Named.of(p.getFileName().toString(), p))
                    .toList();
        }
        // An empty corpus must fail, not pass by running nothing.
        assertFalse(cases.isEmpty(), () -> "No selection cases in " + CASES_DIR.toAbsolutePath());
        return cases.stream();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("cases")
    void selectionMatchesTheCase(Path caseFile) throws IOException {
        Map<?, ?> c = (Map<?, ?>) JsonValue.parse(Files.readString(caseFile, StandardCharsets.UTF_8));
        List<Select.Example> examples = ((List<?>) c.get("examples"))
                .stream()
                        .map(o -> (Map<?, ?>) o)
                        .map(e -> new Select.Example(
                                (String) e.get("oathPath"), (String) e.get("key"), strings(e.get("tags"))))
                        .toList();
        Select.ResolvedSelector selector = selector((Map<?, ?>) c.get("selector"));
        Object error = c.get("error");
        if (error == null) {
            List<String> picked = Select.selectExamples(selector, examples).stream()
                    .map(e -> e.oathPath() + "\t" + e.key())
                    .toList();
            assertEquals(strings(c.get("selected")), picked);
        } else {
            Select.SelectionException thrown =
                    assertThrows(Select.SelectionException.class, () -> Select.selectExamples(selector, examples));
            assertEquals(error, thrown.getMessage());
        }
    }

    private static Select.ResolvedSelector selector(Map<?, ?> s) {
        return switch ((String) s.get("select")) {
            case "glob" -> new Select.Glob(strings(s.get("oathPaths")));
            case "file" -> new Select.File((String) s.get("path"), (String) s.get("text"));
            case "tag" -> new Select.Tag(strings(s.get("tags")));
            default -> throw new IllegalArgumentException("unknown selector " + s.get("select"));
        };
    }

    private static List<String> strings(Object list) {
        return ((List<?>) list).stream().map(o -> (String) o).toList();
    }
}
