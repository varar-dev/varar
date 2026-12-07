package dev.varar.kotlin

import dev.varar.Steps
import dev.varar.core.CellDiff
import dev.varar.core.Execute
import dev.varar.core.Parse
import dev.varar.core.Plan
import dev.varar.core.Reference
import java.util.function.Function
import kotlinx.coroutines.delay
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Test

class ExecuteIntegrationTest {

    data class Ctx(val cukes: Int = 0)

    private fun steps() =
        steps(::Ctx) {
            stimulus("I have {int} cukes") { n: Int -> copy(cukes = n) }
            stimulus("I eat {int} cukes") { n: Int ->
                delay(1) // proves a genuinely suspending handler runs through runBlocking
                copy(cukes = cukes - n)
            }
            sensor("I should have {int} cukes left") { cukes }
        }

    private fun execute(source: String) {
        val bound = Steps.bind(steps())
        val plan =
            Plan.plan(Parse.parse("cukes.md", source), bound.registry(), Reference.emptyWorkspace())
        val ports =
            Execute.ExecutePorts(
                Execute.Reporter {},
                Function { bound.stateFactory()!!.apply(null) },
                null,
            )
        Execute.executePlan(plan, ports)
    }

    @Test
    fun `passing example evolves boxed state and satisfies the sensor comparison`() {
        execute(
            "# Cukes\n\n## Eating\n\nI have 8 cukes. I eat 3 cukes. I should have 5 cukes left.\n"
        )
    }

    @Test
    fun `mismatching sensor return fails with a span-anchored cell mismatch`() {
        // Sensor returns 5 but the Markdown claims 99 -> compared against the
        // last captured parameter -> CellMismatchException from the pure core.
        assertThrows(CellDiff.CellMismatchException::class.java) {
            execute(
                "# Cukes\n\n## Eating\n\nI have 8 cukes. I eat 3 cukes. I should have 99 cukes left.\n"
            )
        }
    }
}
