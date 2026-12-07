package dev.varar.kotlin

import dev.varar.Steps
import dev.varar.core.Parse
import dev.varar.core.Plan
import dev.varar.core.Reference
import dev.varar.kotlin.conformance.bundle13.steps as bundle13Steps
import dev.varar.kotlin.conformance.bundle29.flightsSteps
import dev.varar.kotlin.conformance.bundle29.placesSteps
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class ParameterTypeTest {

    data class Ctx(val color: String = "")

    @Test
    fun `custom parameter type transforms captures before the handler sees them`() {
        val bound =
            Steps.bind(
                steps(::Ctx) {
                    param("color", Regex("red|green|blue")) { captures -> captures[0].uppercase() }
                    stimulus("I pick {color}") { c: String -> copy(color = c) }
                }
            )

        val plan =
            Plan.plan(
                Parse.parse("colors.md", "# Colors\n\n## Picking\n\nI pick red.\n"),
                bound.registry(),
                Reference.emptyWorkspace(),
            )
        assertEquals(listOf<Any>("RED"), plan.examples()[0].steps()[0].args())
    }

    @Test
    fun `a parameter type may be declared after the step that uses it`() {
        val bound =
            Steps.bind(
                steps(::Ctx) {
                    stimulus("I pick {color}") { c: String -> copy(color = c) }
                    param("color", Regex("red|green|blue")) { captures -> captures[0].uppercase() }
                }
            )

        val plan =
            Plan.plan(
                Parse.parse("colors.md", "# Colors\n\n## Picking\n\nI pick red.\n"),
                bound.registry(),
                Reference.emptyWorkspace(),
            )
        assertEquals(listOf<Any>("RED"), plan.examples()[0].steps()[0].args())
    }

    // The cross-file cases use the conformance fixtures: merging keys each file's state
    // factory by source file, so the step files must be files of their own.

    @Test
    fun `a parameter type declared in one step file is usable in a file loaded earlier`() {
        val merged = Steps.merge(listOf(Steps.bind(flightsSteps), Steps.bind(placesSteps)))

        val plan =
            Plan.plan(
                Parse.parse("f.md", "# F\n\n## Flying\n\nI fly to OSL.\n"),
                merged.registry(),
                Reference.emptyWorkspace(),
            )
        // places.steps.kt's lowercasing parse runs for flights.steps.kt's step.
        assertEquals(listOf<Any>("osl"), plan.examples()[0].steps()[0].args())
    }

    @Test
    fun `the same parameter type name declared in two step files is rejected naming both`() {
        val bounds = listOf(Steps.bind(bundle13Steps), Steps.bind(placesSteps))

        val e = assertThrows(IllegalArgumentException::class.java) { Steps.merge(bounds) }
        assertTrue(e.message!!.contains("duplicate parameter type {airport} at ")) {
            e.message
        }
        assertTrue(e.message!!.contains("airports.steps.kt:")) { e.message }
        assertTrue(e.message!!.contains("places.steps.kt:")) { e.message }
    }

    @Test
    fun `a parameter type no step file declares is rejected naming the step's source location`() {
        // flights.steps.kt alone: nothing declares {airport}.
        val bounds = listOf(Steps.bind(flightsSteps))

        val e = assertThrows(IllegalArgumentException::class.java) { Steps.merge(bounds) }
        assertTrue(e.message!!.contains("Undefined parameter type {airport}")) { e.message }
        assertTrue(e.message!!.contains("flights.steps.kt:")) { e.message }
    }

    @Test
    fun `the built-in emph parameter type strips emphasis delimiters`() {
        val bound = Steps.bind(steps(::Ctx) { stimulus("I mention {emph}") { _: String -> this } })

        val italic =
            Plan.plan(
                Parse.parse("m.md", "# M\n\n## One\n\nI mention *Emma*.\n"),
                bound.registry(),
                Reference.emptyWorkspace(),
            )
        assertEquals(listOf<Any>("Emma"), italic.examples()[0].steps()[0].args())

        val bold =
            Plan.plan(
                Parse.parse("m.md", "# M\n\n## Two\n\nI mention **Emma**.\n"),
                bound.registry(),
                Reference.emptyWorkspace(),
            )
        assertEquals(listOf<Any>("Emma"), bold.examples()[0].steps()[0].args())
    }
}
