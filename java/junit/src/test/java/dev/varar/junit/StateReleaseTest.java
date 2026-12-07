package dev.varar.junit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectFile;

import dev.varar.core.JsonValue;
import dev.varar.junit.fixtures.LockSteps;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.platform.testkit.engine.EngineExecutionResults;
import org.junit.platform.testkit.engine.EngineTestKit;

/**
 * ADR 0021 through the JUnit engine: a state's {@code close()} that throws fails a passing example,
 * is reported beside a failed example's own failure as a suppressed exception, and is written to
 * the run result as {@code releaseFailures}.
 */
class StateReleaseTest {

    private static EngineExecutionResults execute(Path workspace, String oath) throws Exception {
        Files.writeString(
                workspace.resolve("varar.config.json"),
                "{ \"docs\": { \"include\": [\"*.md\"], \"exclude\": [] }, \"steps\": [\""
                        + LockSteps.class.getName()
                        + "\"] }",
                StandardCharsets.UTF_8);
        Files.writeString(workspace.resolve("vault.md"), oath, StandardCharsets.UTF_8);
        return EngineTestKit.engine("varar")
                .selectors(selectFile(workspace.resolve("vault.md").toString()))
                .configurationParameter(ConfigBridge.CONFIG_ROOT_KEY, workspace.toString())
                .execute();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> onlyExample(Path workspace) throws Exception {
        Map<String, Object> results = (Map<String, Object>)
                JsonValue.parse(Files.readString(workspace.resolve(".varar/vault.md.json"), StandardCharsets.UTF_8));
        assertEquals(3, ((Number) results.get("version")).intValue());
        return (Map<String, Object>) ((List<Object>) results.get("examples")).get(0);
    }

    @Test
    @SuppressWarnings("unchecked")
    void aCloseThatThrowsFailsAPassingExample(@TempDir Path workspace) throws Exception {
        EngineExecutionResults results = execute(workspace, "# Vault\n\nI jam the lock.\n");

        Throwable thrown = results.testEvents()
                .failed()
                .list()
                .get(0)
                .getRequiredPayload(org.junit.platform.engine.TestExecutionResult.class)
                .getThrowable()
                .orElseThrow();
        assertEquals("line 3: releasing the example's state failed: the lock jammed", thrown.getMessage());
        assertEquals("the lock jammed", thrown.getCause().getMessage());

        Map<String, Object> example = onlyExample(workspace);
        assertEquals("failed", example.get("status"));
        assertFalse(example.containsKey("failure"), "the steps passed");
        List<Object> released = (List<Object>) example.get("releaseFailures");
        assertEquals(1, released.size());
        Map<String, Object> failure = (Map<String, Object>) released.get(0);
        assertEquals(3, ((Number) failure.get("line")).intValue());
        assertEquals("the lock jammed", failure.get("message"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void aCloseThatThrowsIsReportedBesideTheExamplesOwnFailure(@TempDir Path workspace) throws Exception {
        EngineExecutionResults results = execute(workspace, "# Vault\n\nI jam the lock. the vault caves in.\n");

        Throwable thrown = results.testEvents()
                .failed()
                .list()
                .get(0)
                .getRequiredPayload(org.junit.platform.engine.TestExecutionResult.class)
                .getThrowable()
                .orElseThrow();
        Throwable own = thrown.getCause();
        assertEquals("the vault caved in", own.getMessage());
        assertEquals(1, own.getSuppressed().length);
        assertEquals("the lock jammed", own.getSuppressed()[0].getMessage());
        assertTrue(thrown.getMessage().contains("releasing the example's state also failed"), thrown.getMessage());

        Map<String, Object> example = onlyExample(workspace);
        assertEquals("the vault caved in", ((Map<String, Object>) example.get("failure")).get("message"));
        List<Object> released = (List<Object>) example.get("releaseFailures");
        assertEquals("the lock jammed", ((Map<String, Object>) released.get(0)).get("message"));
    }
}
