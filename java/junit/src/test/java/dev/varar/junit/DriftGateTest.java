package dev.varar.junit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectFile;
import static org.junit.platform.testkit.engine.EventConditions.event;
import static org.junit.platform.testkit.engine.EventConditions.finishedWithFailure;
import static org.junit.platform.testkit.engine.EventConditions.test;
import static org.junit.platform.testkit.engine.TestExecutionResultConditions.message;

import dev.varar.core.Drift;
import dev.varar.junit.fixtures.WidgetSteps;
import java.io.ByteArrayOutputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.platform.testkit.engine.EngineExecutionResults;
import org.junit.platform.testkit.engine.EngineTestKit;

/** The JUnit surface of the drift gate: a drifted paragraph fails; -Dvarar.update accepts it. */
class DriftGateTest {

    private static void writeProject(Path workspace) throws Exception {
        Files.writeString(
                workspace.resolve("varar.config.json"),
                "{ \"docs\": { \"include\": [\"*.md\"], \"exclude\": [] }, \"steps\": [\""
                        + WidgetSteps.class.getName()
                        + "\"] }",
                StandardCharsets.UTF_8);
        // The first paragraph is prose now — it matches no WidgetSteps expression. The second still
        // matches, so the oath keeps a live example (one with none is an error of its own, #220).
        Files.writeString(
                workspace.resolve("vault.md"), "The vault is sealed.\n\nI have 3 widgets.\n", StandardCharsets.UTF_8);
    }

    private static void writeLock(Path workspace) throws Exception {
        writeProject(workspace);
        Files.writeString(
                workspace.resolve("varar.lock"),
                Drift.LOCK_HEADER + "\nvault.md\tThe vault is sealed\nvault.md\tI have 3 widgets\n",
                StandardCharsets.UTF_8);
    }

    private static void writeLegacyLock(Path workspace) throws Exception {
        writeProject(workspace);
        Files.writeString(
                workspace.resolve("varar.lock.json"),
                "{\"version\":2,\"oaths\":{\"vault.md\":{\"sourceHash\":\"fnv1a:0\",\"examples\":["
                        + "{\"name\":\"The vault is sealed\",\"line\":1},"
                        + "{\"name\":\"I have 3 widgets\",\"line\":3}]}}}",
                StandardCharsets.UTF_8);
    }

    private static EngineExecutionResults execute(Path workspace) {
        return EngineTestKit.engine("varar")
                .selectors(selectFile(workspace.resolve("vault.md").toString()))
                .configurationParameter(ConfigBridge.CONFIG_ROOT_KEY, workspace.toString())
                .execute();
    }

    private static EngineExecutionResults executeInUpdateMode(Path workspace) {
        System.setProperty("varar.update", "true");
        try {
            return execute(workspace);
        } finally {
            System.clearProperty("varar.update");
        }
    }

    private static void assertDrifted(EngineExecutionResults results) {
        assertEquals(1, results.testEvents().failed().count(), "the drifted paragraph fails");
        results.testEvents()
                .assertThatEvents()
                .haveExactly(1, event(test(), finishedWithFailure(message(m -> m.contains("The vault is sealed")))));
    }

    @Test
    void aParagraphThatStoppedMatchingFailsAsDrift(@TempDir Path workspace) throws Exception {
        writeLock(workspace);
        String before = Files.readString(workspace.resolve("varar.lock"));

        assertDrifted(execute(workspace));
        // Unacknowledged drift leaves the baseline untouched.
        assertEquals(before, Files.readString(workspace.resolve("varar.lock")));
    }

    @Test
    void varUpdateAcceptsDrift(@TempDir Path workspace) throws Exception {
        writeLock(workspace);
        EngineExecutionResults results = executeInUpdateMode(workspace);
        assertEquals(0, results.testEvents().failed().count(), "update mode accepts the drift");
        // The now-prose paragraph is gone from the re-recorded baseline: only the live example is left.
        assertEquals(
                Drift.LOCK_HEADER + "\nvault.md\tI have 3 widgets\n",
                Files.readString(workspace.resolve("varar.lock")));
    }

    // ADR 0017: a version 2 varar.lock.json is still read while it is the only baseline.
    @Test
    void aLegacyLockStillGatesDrift(@TempDir Path workspace) throws Exception {
        writeLegacyLock(workspace);
        assertDrifted(execute(workspace));
        assertFalse(Files.exists(workspace.resolve("varar.lock")), "drift writes nothing");
    }

    @Test
    void writingTheLockRetiresTheLegacyFile(@TempDir Path workspace) throws Exception {
        writeLegacyLock(workspace);
        executeInUpdateMode(workspace);
        assertEquals(
                Drift.LOCK_HEADER + "\nvault.md\tI have 3 widgets\n",
                Files.readString(workspace.resolve("varar.lock")));
        assertFalse(Files.exists(workspace.resolve("varar.lock.json")), "the legacy lock is deleted");
    }

    // #120: a clean run that rewrites the baseline names each paragraph that became an example.
    @Test
    void aParagraphThatBecameAnExampleIsReportedWhenTheBaselineIsRewritten(@TempDir Path workspace) throws Exception {
        writeProject(workspace);
        Files.writeString(workspace.resolve("vault.md"), "I have 3 widgets.\n", StandardCharsets.UTF_8);
        Files.writeString(workspace.resolve("varar.lock"), Drift.LOCK_HEADER + "\nvault.md\n", StandardCharsets.UTF_8);
        PrintStream originalErr = System.err;
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        System.setErr(new PrintStream(err, true, StandardCharsets.UTF_8));
        EngineExecutionResults results;
        try {
            results = execute(workspace);
        } finally {
            System.setErr(originalErr);
        }
        assertEquals(0, results.testEvents().failed().count(), "a new example is reported, never gated");
        assertTrue(
                err.toString(StandardCharsets.UTF_8)
                        .contains("varar: vault.md:1 became an example: \"I have 3 widgets\" \u2014 if that sentence"),
                err.toString(StandardCharsets.UTF_8));
        assertEquals(
                Drift.LOCK_HEADER + "\nvault.md\tI have 3 widgets\n",
                Files.readString(workspace.resolve("varar.lock")));
    }
}
