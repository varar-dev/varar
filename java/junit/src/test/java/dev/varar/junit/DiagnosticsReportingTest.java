package dev.varar.junit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.platform.engine.discovery.DiscoverySelectors.selectFile;
import static org.junit.platform.testkit.engine.EventConditions.displayName;
import static org.junit.platform.testkit.engine.EventConditions.event;
import static org.junit.platform.testkit.engine.EventConditions.finishedWithFailure;
import static org.junit.platform.testkit.engine.EventConditions.test;
import static org.junit.platform.testkit.engine.TestExecutionResultConditions.message;

import dev.varar.junit.fixtures.AmbiguousSteps;
import dev.varar.junit.fixtures.CounterSteps;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.platform.testkit.engine.EngineExecutionResults;
import org.junit.platform.testkit.engine.EngineTestKit;

/**
 * Plan diagnostics are authoring mistakes that fail the run (ADR 0016): an ambiguous step or a
 * broken reference plans to no example, so without a failing test the suite would stay green
 * having checked nothing. Each error-severity diagnostic is one failing test named {@code
 * varar:diagnostic:<code>}, failing with {@code <oathPath>:<line>:<col>: <message>}, once per oath.
 */
class DiagnosticsReportingTest {

    private static void writeProject(Path workspace, String stepsClass, String oath) throws Exception {
        writeProject(workspace, stepsClass, oath, "{}");
    }

    /** As above, with {@code diagnostics} as the config's {@code diagnostics} object. */
    private static void writeProject(Path workspace, String stepsClass, String oath, String diagnostics)
            throws Exception {
        Files.writeString(
                workspace.resolve("varar.config.json"),
                "{ \"docs\": { \"include\": [\"varar/*.md\"], \"exclude\": [] }, \"steps\": [\"" + stepsClass
                        + "\"], \"diagnostics\": " + diagnostics + " }",
                StandardCharsets.UTF_8);
        Files.createDirectories(workspace.resolve("varar"));
        Files.writeString(workspace.resolve("varar/oath.md"), oath, StandardCharsets.UTF_8);
    }

    private static EngineExecutionResults execute(Path workspace) {
        return EngineTestKit.engine("varar")
                .selectors(selectFile(workspace.resolve("varar/oath.md").toString()))
                .configurationParameter(ConfigBridge.CONFIG_ROOT_KEY, workspace.toString())
                .execute();
    }

    @Test
    void aDanglingReferenceFailsTheRunAsOneDiagnosticTest(@TempDir Path workspace) throws Exception {
        writeProject(workspace, CounterSteps.class.getName(), "# Probe\n\n[Nowhere](./nowhere.md)\n");

        EngineExecutionResults results = execute(workspace);

        assertEquals(1, results.testEvents().failed().count(), "one failing test, for the one diagnostic");
        assertEquals(0, results.testEvents().succeeded().count(), "the reference plans to no example");
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1,
                        event(
                                test(),
                                displayName("varar:diagnostic:reference-not-found"),
                                finishedWithFailure(message(
                                        m -> m.startsWith("varar/oath.md:3:1: Reference to \"Nowhere\" points at")))));
        assertFalse(
                Files.exists(workspace.resolve(".varar/varar/oath.md.json")),
                "a diagnostic records no run result — .varar/<oath>.json holds examples only");
    }

    @Test
    void anAmbiguousMatchFailsTheRunAsOneDiagnosticTest(@TempDir Path workspace) throws Exception {
        writeProject(workspace, AmbiguousSteps.class.getName(), "# Cukes\n\nI have 5 cukes.\n");

        EngineExecutionResults results = execute(workspace);

        assertEquals(1, results.testEvents().failed().count(), "one failing test, for the one diagnostic");
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1,
                        event(
                                test(),
                                displayName("varar:diagnostic:ambiguous-match"),
                                finishedWithFailure(message(
                                        m -> m.startsWith("varar/oath.md:3:1: Ambiguous step: \"I have 5 cukes\"")))));
    }

    @Test
    void anOathWithoutDiagnosticsHasNoDiagnosticTest(@TempDir Path workspace) throws Exception {
        writeProject(
                workspace,
                CounterSteps.class.getName(),
                new String(
                        DiagnosticsReportingTest.class
                                .getClassLoader()
                                .getResourceAsStream("examplefixture/counter.md")
                                .readAllBytes(),
                        StandardCharsets.UTF_8));

        EngineExecutionResults results = execute(workspace);

        assertEquals(
                0,
                results.testEvents()
                        .filter(e -> e.getTestDescriptor().getDisplayName().startsWith("varar:diagnostic:"))
                        .count(),
                "counter.md's sentences match unambiguously — no diagnostic, so no diagnostic test");
        assertEquals(0, results.testEvents().failed().count());
    }

    // #220: the level of a configurable diagnostic comes from varar.config.json's `diagnostics`.
    private static final String SENSORLESS = "# Counter\n\nI add 5 to the counter.\n";

    @Test
    void anExampleWithoutASensorFailsTheRunWhenTheConfigMakesItAnError(@TempDir Path workspace) throws Exception {
        writeProject(workspace, CounterSteps.class.getName(), SENSORLESS, "{ \"example-without-sensor\": \"error\" }");

        EngineExecutionResults results = execute(workspace);

        assertEquals(1, results.testEvents().failed().count(), "one failing test, for the one diagnostic");
        assertEquals(1, results.testEvents().succeeded().count(), "the example itself still runs, and passes");
        results.testEvents()
                .assertThatEvents()
                .haveExactly(
                        1,
                        event(
                                test(),
                                displayName("varar:diagnostic:example-without-sensor"),
                                finishedWithFailure(
                                        message("varar/oath.md:3:1: This example has no sensor, so it checks nothing "
                                                + "but that its steps don't throw. Write a sensor for the outcome it "
                                                + "describes."))));
    }

    @Test
    void anExampleWithoutASensorPassesByDefault(@TempDir Path workspace) throws Exception {
        writeProject(workspace, CounterSteps.class.getName(), SENSORLESS);

        EngineExecutionResults results = execute(workspace);

        assertEquals(0, results.testEvents().failed().count(), "a warning does not fail the run");
        assertEquals(1, results.testEvents().succeeded().count());
        assertEquals(
                0,
                results.testEvents()
                        .filter(e -> e.getTestDescriptor().getDisplayName().startsWith("varar:diagnostic:"))
                        .count(),
                "a warning-severity diagnostic is no test");
    }
}
