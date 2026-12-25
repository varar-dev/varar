package dev.varar.kotest

import java.nio.file.Path
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.junit.platform.engine.discovery.DiscoverySelectors.selectClass
import org.junit.platform.testkit.engine.EngineTestKit
import org.junit.platform.testkit.engine.EventConditions.event
import org.junit.platform.testkit.engine.EventConditions.finishedWithFailure
import org.junit.platform.testkit.engine.EventConditions.test
import org.junit.platform.testkit.engine.TestExecutionResultConditions.message

/**
 * An oath whose first paragraph the committed baseline recorded as an example but which now matches
 * no step. Driven ONLY by [OathSpecDriftTest] (name doesn't match Surefire's *Test includes, so it
 * never fails the module's own build). The committed `kotest-drift/varar.lock` is preserved on an
 * unacknowledged drift (never rewritten), so this fixture is stable across runs.
 */
class DriftOathSpec : OathSpec(root = Path.of("src/test/resources/kotest-drift"))

class OathSpecDriftTest {

    @Test
    fun `a drifted paragraph surfaces as a failing Kotest test`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(DriftOathSpec::class.java))
                .execute()

        assertEquals(1, results.testEvents().failed().count(), "expected exactly one drift failure")
        results
            .testEvents()
            .assertThatEvents()
            .haveExactly(
                1,
                event(test(), finishedWithFailure(message { it.contains("The vault is sealed") })),
            )
    }
}
