package dev.varar.config;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.varar.core.Diagnostics;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ConfigTest {

    @Test
    void parsesAllKeys() {
        Config config = Config.parse("""
                {
                  "docs": { "include": ["oaths/**/*.md"], "exclude": ["oaths/wip/**"] },
                  "steps": ["**/*Steps.java"],
                  "snippets": { "java": "J" }
                }
                """, "varar.config.json");
        assertEquals(List.of("oaths/**/*.md"), config.docsInclude());
        assertEquals(List.of("oaths/wip/**"), config.docsExclude());
        assertEquals(List.of("**/*Steps.java"), config.steps());
        assertEquals(Map.of("java", "J"), config.snippets());
    }

    @Test
    void allKeysOptionalAndSchemaKeyIgnored() {
        assertEquals(Config.empty(), Config.parse("{ \"$schema\": \"x\" }", "varar.config.json"));
    }

    @Test
    void unknownKeyIsRejected() {
        IllegalArgumentException e = assertThrows(
                IllegalArgumentException.class, () -> Config.parse("{ \"vars\": {} }", "varar.config.json"));
        assertTrue(e.getMessage().contains("unknown key"), e.getMessage());
        assertTrue(e.getMessage().startsWith("varar.config.json"), e.getMessage());
    }

    @Test
    void wrongTypeIsRejected() {
        assertThrows(IllegalArgumentException.class, () -> Config.parse("{ \"steps\": \"x\" }", "varar.config.json"));
        assertThrows(
                IllegalArgumentException.class,
                () -> Config.parse("{ \"snippets\": { \"java\": 1 } }", "varar.config.json"));
    }

    @Test
    void loadReadsFileAndMissingFileIsEmpty(@TempDir Path dir) throws IOException {
        assertEquals(Config.empty(), Config.load(dir));
        Files.writeString(
                dir.resolve("varar.config.json"),
                "{ \"docs\": { \"include\": [\"**/*.md\"] } }",
                StandardCharsets.UTF_8);
        assertEquals(List.of("**/*.md"), Config.load(dir).docsInclude());
    }

    @Test
    void recordIsImmutable() {
        Config config = Config.empty();
        assertThrows(UnsupportedOperationException.class, () -> config.steps().add("x"));
    }

    @Test
    void diagnosticsALevelPerConfigurableCodeAnUnknownCodeOrLevelThrows() {
        assertEquals(
                Map.of("example-without-sensor", Diagnostics.DiagnosticLevel.ERROR),
                diagnostics("{ \"example-without-sensor\": \"error\" }"));
        assertEquals(Map.of(), diagnostics("{}"));
        assertEquals(Map.of(), diagnostics("null"));
        assertEquals(Map.of(), Config.parse("{}", "varar.config.json").diagnostics());
        assertEquals(
                "varar.config.json: unknown key 'diagnostics.example-without-sensors' (known: example-without-sensor)",
                assertThrows(
                                IllegalArgumentException.class,
                                () -> diagnostics("{ \"example-without-sensors\": \"error\" }"))
                        .getMessage());
        assertEquals(
                "varar.config.json: 'diagnostics.example-without-sensor' must be one of off, warn, error",
                assertThrows(
                                IllegalArgumentException.class,
                                () -> diagnostics("{ \"example-without-sensor\": \"strict\" }"))
                        .getMessage());
        assertEquals(
                "varar.config.json: 'diagnostics' must be an object",
                assertThrows(IllegalArgumentException.class, () -> diagnostics("[\"example-without-sensor\"]"))
                        .getMessage());
    }

    private static Map<String, Diagnostics.DiagnosticLevel> diagnostics(String json) {
        return Config.parse("{ \"diagnostics\": " + json + " }", "varar.config.json")
                .diagnostics();
    }
}
