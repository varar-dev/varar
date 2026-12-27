package dev.varar.kotest

import java.nio.file.Files
import java.nio.file.Path
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.junit.platform.engine.discovery.DiscoverySelectors.selectClass
import org.junit.platform.testkit.engine.EngineTestKit
import org.junit.platform.testkit.engine.EventConditions.displayName
import org.junit.platform.testkit.engine.EventConditions.event
import org.junit.platform.testkit.engine.EventConditions.finishedWithFailure
import org.junit.platform.testkit.engine.EventConditions.test
import org.junit.platform.testkit.engine.TestExecutionResultConditions.message

/**
 * A project whose one example has no sensor, written under `target/` (so neither its lock nor its
 * run results land in the source tree), with [diagnostics] as its config's `diagnostics` (none when
 * null).
 */
private fun sensorlessProject(name: String, diagnostics: String?): Path {
    val root = Path.of("target", name)
    root.toFile().deleteRecursively()
    Files.createDirectories(root.resolve("oaths"))
    val levels = diagnostics?.let { ",\n  \"diagnostics\": $it" } ?: ""
    Files.writeString(
        root.resolve("varar.config.json"),
        "{\n  \"docs\": { \"include\": [\"oaths/**/*.md\"], \"exclude\": [] },\n" +
            "  \"steps\": [\"dev.varar.kotest.fixtures.SmokeSteps\"]$levels\n}\n",
    )
    Files.writeString(root.resolve("oaths/cukes.md"), "# Cukes\n\nI have 8 cukes. I eat 3 cukes.\n")
    return root
}

private val ERROR_ROOT =
    sensorlessProject("kotest-sensorless-error", "{ \"example-without-sensor\": \"error\" }")
private val DEFAULT_ROOT = sensorlessProject("kotest-sensorless-default", null)

/**
 * Driven ONLY by [OathSpecDiagnosticLevelTest] (its name doesn't match Surefire's *Test includes).
 */
class SensorlessErrorOathSpec : OathSpec(ERROR_ROOT)

class SensorlessDefaultOathSpec : OathSpec(DEFAULT_ROOT)

/**
 * The level of a configurable diagnostic comes from varar.config.json's `diagnostics` (#220): at
 * `error` an example with no sensor fails the run like any plan error; at the default, `warn`, the
 * run ignores it.
 */
class OathSpecDiagnosticLevelTest {

    @Test
    fun `an example without a sensor fails the run when the config makes it an error`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(SensorlessErrorOathSpec::class.java))
                .execute()

        results.testEvents().assertStatistics { it.succeeded(1).failed(1) }
        results
            .testEvents()
            .assertThatEvents()
            .haveExactly(
                1,
                event(
                    test(),
                    displayName("varar:diagnostic:example-without-sensor"),
                    finishedWithFailure(
                        message {
                            it ==
                                "oaths/cukes.md:3:1: This example has no sensor, so it checks " +
                                    "nothing but that its steps don't throw. Write a sensor for " +
                                    "the outcome it describes."
                        }
                    ),
                ),
            )
    }

    @Test
    fun `an example without a sensor passes by default`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(SensorlessDefaultOathSpec::class.java))
                .execute()

        results.testEvents().assertStatistics { it.succeeded(1).failed(0) }
        assertEquals(
            0,
            results
                .testEvents()
                .filter { it.testDescriptor.displayName.startsWith("varar:diagnostic:") }
                .count(),
        )
    }
}
