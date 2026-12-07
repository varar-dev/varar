package dev.varar.kotest

import java.nio.file.Files
import java.nio.file.Path
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.platform.engine.discovery.DiscoverySelectors.selectClass
import org.junit.platform.testkit.engine.EngineTestKit
import org.junit.platform.testkit.engine.EventConditions.displayName
import org.junit.platform.testkit.engine.EventConditions.event
import org.junit.platform.testkit.engine.EventConditions.finishedWithFailure
import org.junit.platform.testkit.engine.EventConditions.skippedWithReason
import org.junit.platform.testkit.engine.EventConditions.test
import org.junit.platform.testkit.engine.TestExecutionResultConditions.message

/**
 * A project with one tagged and one untagged example, written under `target/` (so neither its lock
 * nor its run results land in the source tree), fresh for each spec that uses it.
 */
private fun groupProject(name: String): Path {
    val root = Path.of("target", name)
    root.toFile().deleteRecursively()
    Files.createDirectories(root.resolve("oaths"))
    Files.writeString(
        root.resolve("varar.config.json"),
        """
        {
          "docs": { "include": ["oaths/**/*.md"], "exclude": [] },
          "steps": ["dev.varar.kotest.fixtures.SmokeSteps"],
          "groups": { "smoke": { "select": "tag", "tags": ["smoke"] } }
        }
        """
            .trimIndent(),
    )
    Files.writeString(
        root.resolve("oaths/cukes.md"),
        "# Cukes\n\n<!-- @smoke -->\nI have 8 cukes. I eat 3 cukes. I should have 5 cukes left.\n\n" +
            "---\n\nI have 9 cukes. I eat 4 cukes. I should have 5 cukes left.\n",
    )
    return root
}

private val GROUP_ROOT = groupProject("kotest-group")
private val UNKNOWN_GROUP_ROOT = groupProject("kotest-unknown-group")

/** Driven ONLY by [OathSpecGroupTest] (its name doesn't match Surefire's *Test includes). */
class GroupOathSpec : OathSpec(GROUP_ROOT, mapOf("VARAR_GROUP" to "smoke"))

class UnknownGroupOathSpec : OathSpec(UNKNOWN_GROUP_ROOT, mapOf("VARAR_GROUP" to "nope"))

/**
 * `VARAR_GROUP` filters a run (ADR 0020): the group's examples run, every other one is Kotest's own
 * ignored test and `skipped` in the run result, and a group the run cannot honour fails it before
 * any example runs.
 */
class OathSpecGroupTest {

    @Test
    fun `examples outside the group are skipped and recorded so`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(GroupOathSpec::class.java))
                .execute()

        results.testEvents().assertStatistics { it.succeeded(1).skipped(1).failed(0) }
        results
            .testEvents()
            .assertThatEvents()
            .haveExactly(
                1,
                event(test(), skippedWithReason("not in the group picked with VARAR_GROUP")),
            )
        val json = Files.readString(GROUP_ROOT.resolve(".varar/smoke/oaths/cukes.md.json"))
        assertTrue(json.contains("\"group\": \"smoke\""), json)
        assertTrue(
            json.indexOf("\"passed\"") < json.indexOf("\"skipped\""),
            "document order: $json",
        )
        assertFalse(json.contains("\"failure\""), json)
        assertFalse(Files.exists(GROUP_ROOT.resolve(".varar/oaths/cukes.md.json")))
    }

    @Test
    fun `an unknown group fails the run before any example runs`() {
        val results =
            EngineTestKit.engine("kotest")
                .selectors(selectClass(UnknownGroupOathSpec::class.java))
                .execute()

        val expected = "VARAR_GROUP=nope names no group in varar.config.json (declared: smoke)"
        assertEquals(1, results.testEvents().started().count())
        results
            .testEvents()
            .assertThatEvents()
            .haveExactly(
                1,
                event(
                    test(),
                    displayName("varar:group: $expected"),
                    finishedWithFailure(message(expected)),
                ),
            )
        assertFalse(Files.exists(UNKNOWN_GROUP_ROOT.resolve(".varar")))
    }
}
