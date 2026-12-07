package dev.varar.junit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectFile;
import static org.junit.platform.testkit.engine.EventConditions.displayName;
import static org.junit.platform.testkit.engine.EventConditions.event;
import static org.junit.platform.testkit.engine.EventConditions.finishedWithFailure;
import static org.junit.platform.testkit.engine.EventConditions.skippedWithReason;
import static org.junit.platform.testkit.engine.EventConditions.test;
import static org.junit.platform.testkit.engine.TestExecutionResultConditions.message;

import dev.varar.junit.fixtures.WidgetSteps;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.platform.testkit.engine.EngineExecutionResults;
import org.junit.platform.testkit.engine.EngineTestKit;

/**
 * {@code VARAR_GROUP} filters a run (ADR 0020): the group's examples run, every other one is
 * skipped with the platform's own skip and recorded as {@code skipped}, and a group the run cannot
 * honour fails it before any example runs.
 */
class GroupRunTest {

    private static final String OATH = "# Vault\n\n<!-- @smoke -->\nI have 3 widgets, and I should have 3 widgets.\n\n"
            + "---\n\nI have 9 widgets, and I should have 9 widgets.\n";

    private static void writeProject(Path workspace, String groups) throws Exception {
        Files.writeString(
                workspace.resolve("varar.config.json"),
                "{ \"docs\": { \"include\": [\"*.md\"], \"exclude\": [] }, \"steps\": [\""
                        + WidgetSteps.class.getName()
                        + "\"], \"groups\": "
                        + groups
                        + " }",
                StandardCharsets.UTF_8);
        Files.writeString(workspace.resolve("vault.md"), OATH, StandardCharsets.UTF_8);
    }

    private static EngineExecutionResults execute(Path workspace, String group) {
        return EngineTestKit.engine(new OathTestEngine(Map.of("VARAR_GROUP", group)))
                .selectors(selectFile(workspace.resolve("vault.md").toString()))
                .configurationParameter(ConfigBridge.CONFIG_ROOT_KEY, workspace.toString())
                .execute();
    }

    @Test
    void examplesOutsideTheGroupAreSkippedAndRecordedSo(@TempDir Path workspace) throws Exception {
        writeProject(workspace, "{ \"smoke\": { \"select\": \"tag\", \"tags\": [\"smoke\"] } }");
        EngineExecutionResults results = execute(workspace, "smoke");

        results.testEvents()
                .assertStatistics(stats -> stats.succeeded(1).skipped(1).failed(0));
        results.testEvents()
                .assertThatEvents()
                .haveExactly(1, event(test(), skippedWithReason("not in the group picked with VARAR_GROUP")));

        Path record = workspace.resolve(".varar/smoke/vault.md.json");
        String json = Files.readString(record, StandardCharsets.UTF_8);
        assertTrue(json.contains("\"group\": \"smoke\""), json);
        assertTrue(json.contains("\"status\": \"passed\""), json);
        assertTrue(json.contains("\"status\": \"skipped\""), json);
        assertFalse(json.contains("\"failure\""), json);
        assertFalse(Files.exists(workspace.resolve(".varar/vault.md.json")), "the full run's result is left alone");
    }

    @Test
    void anUnknownGroupFailsTheRunBeforeAnyExampleRuns(@TempDir Path workspace) throws Exception {
        writeProject(workspace, "{ \"smoke\": { \"select\": \"tag\", \"tags\": [\"smoke\"] } }");
        EngineExecutionResults results = execute(workspace, "nope");

        String expected = "VARAR_GROUP=nope names no group in varar.config.json (declared: smoke)";
        results.testEvents().assertStatistics(stats -> stats.started(1).failed(1));
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1,
                        event(test(), displayName("varar:group: " + expected), finishedWithFailure(message(expected))));
        assertFalse(Files.exists(workspace.resolve(".varar")), "no example ran, so nothing was recorded");
    }

    @Test
    void aSelectionFileLineNamingNoDiscoveredOathFailsTheRun(@TempDir Path workspace) throws Exception {
        writeProject(workspace, "{ \"picked\": { \"select\": \"file\", \"path\": \"picked.select\" } }");
        Files.writeString(workspace.resolve("picked.select"), "vault.md\ngone.md\n", StandardCharsets.UTF_8);
        EngineExecutionResults results = execute(workspace, "picked");

        results.testEvents().assertStatistics(stats -> stats.started(1).failed(1));
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1, event(test(), finishedWithFailure(message("picked.select:2: no example is in gone.md"))));
    }

    @Test
    void aSelectionFileLineOfThisOathSelectingNothingFailsTheOath(@TempDir Path workspace) throws Exception {
        writeProject(workspace, "{ \"picked\": { \"select\": \"file\", \"path\": \"picked.select\" } }");
        Files.writeString(workspace.resolve("picked.select"), "vault.md\tno such key\n", StandardCharsets.UTF_8);
        EngineExecutionResults results = execute(workspace, "picked");

        results.testEvents()
                .assertStatistics(stats -> stats.succeeded(0).skipped(2).failed(1));
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1,
                        event(
                                test(),
                                displayName("varar:selection"),
                                finishedWithFailure(message(
                                        "picked.select:1: no example in vault.md has the key \"no such key\""))));
        assertEquals(
                2,
                Files.readString(workspace.resolve(".varar/picked/vault.md.json"), StandardCharsets.UTF_8)
                                .split("\"skipped\"", -1)
                                .length
                        - 1);
    }
}
