package dev.varar.kotest

import java.nio.file.Files
import java.nio.file.Path
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Test
import org.junit.platform.engine.discovery.DiscoverySelectors.selectClass
import org.junit.platform.testkit.engine.EngineTestKit
import org.junit.platform.testkit.engine.EventConditions.displayName
import org.junit.platform.testkit.engine.EventConditions.event
import org.junit.platform.testkit.engine.EventConditions.finishedWithFailure
import org.junit.platform.testkit.engine.EventConditions.test
import org.junit.platform.testkit.engine.TestExecutionResultConditions.message

private const val DIAGNOSTIC_ROOT = "src/test/resources/kotest-diagnostic"

/**
 * Two oaths that plan to zero examples because of an authoring mistake: a dangling reference block
 * and an ambiguous step. Driven ONLY by [OathSpecDiagnosticTest] (name doesn't match Surefire's
 * *Test includes, so it never fails the module's own build).
 */
class DiagnosticOathSpec : OathSpec(root = Path.of(DIAGNOSTIC_ROOT))

/** The smoke oath, which has no diagnostic — re-run here to prove it yields no diagnostic test. */
class CleanOathSpec : OathSpec(root = Path.of("src/test/resources/kotest-smoke"))

/**
 * Plan diagnostics are authoring mistakes that fail the run (ADR 0016): one failing test per
 * diagnostic, named `varar:diagnostic:<code>`, failing with `<oathPath>:<line>:<col>: <message>`.
 */
class OathSpecDiagnosticTest {

    @Test
    fun `a dangling reference and an ambiguous step each fail as one diagnostic test`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(DiagnosticOathSpec::class.java))
                .execute()

        assertEquals(2, results.testEvents().failed().count(), "one failing test per diagnostic")
        results
            .testEvents()
            .assertThatEvents()
            .haveExactly(
                1,
                event(
                    test(),
                    displayName("varar:diagnostic:reference-not-found"),
                    finishedWithFailure(
                        message {
                            it.startsWith(
                                "oaths/dangling.md:3:1: Reference to \"Nowhere\" points at"
                            )
                        }
                    ),
                ),
            )
            .haveExactly(
                1,
                event(
                    test(),
                    displayName("varar:diagnostic:ambiguous-match"),
                    finishedWithFailure(
                        message {
                            it.startsWith(
                                "oaths/ambiguous.md:3:1: Ambiguous step: \"I have 5 cukes\""
                            )
                        }
                    ),
                ),
            )
        assertFalse(
            Files.exists(Path.of(DIAGNOSTIC_ROOT, ".varar")),
            "a diagnostic records no run result — .varar/<oath>.json holds examples only",
        )
    }

    @Test
    fun `an oath without diagnostics has no diagnostic test`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(CleanOathSpec::class.java))
                .execute()

        assertEquals(
            0,
            results
                .testEvents()
                .filter { it.testDescriptor.displayName.startsWith("varar:diagnostic:") }
                .count(),
        )
        assertEquals(0, results.testEvents().failed().count())
    }
}
