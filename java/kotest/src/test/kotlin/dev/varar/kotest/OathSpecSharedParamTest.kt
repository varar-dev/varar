package dev.varar.kotest

import java.nio.file.Path
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import org.junit.platform.engine.discovery.DiscoverySelectors.selectClass
import org.junit.platform.testkit.engine.EngineTestKit

/**
 * Driven programmatically by [OathSpecSharedParamTest] via EngineTestKit, so the counts can be
 * asserted. Config comes from `src/test/resources/kotest-shared-param/varar.config.json`: two step
 * files loaded by package wildcard, in name order — `flights.steps.kt` USES `{airport}`,
 * `places.steps.kt` DECLARES it.
 */
class SharedParamOathSpec : OathSpec(root = Path.of("src/test/resources/kotest-shared-param"))

/**
 * Parameter types live in one registry for the whole project, through the real Kotest adapter: a
 * type declared in one step file is usable in a file loaded before it, and its parse (lowercasing —
 * the oath says "osl" for OSL) runs for that other file's step.
 */
class OathSpecSharedParamTest {

    @Test
    fun `a parameter type declared in one step file is usable in another loaded earlier`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(SharedParamOathSpec::class.java))
                .execute()

        assertEquals(0, results.testEvents().failed().count(), "no example may fail")
        // Guards against a silent zero-examples pass: the one example ran, and passed.
        assertEquals(1, results.testEvents().succeeded().count()) {
            results.allEvents().list().joinToString("\n")
        }
    }
}
