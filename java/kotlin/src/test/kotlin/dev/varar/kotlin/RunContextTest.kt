package dev.varar.kotlin

import dev.varar.StepDefinitions
import dev.varar.Steps
import dev.varar.core.Execute
import dev.varar.core.Parse
import dev.varar.core.Plan
import dev.varar.core.Reference
import dev.varar.core.Release
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Test

/**
 * ADR 0021 in the Kotlin facade: a state that implements [AutoCloseable] is closed when the example
 * ends — the last one, the one the last stimulus returned — and reads what failed the example from
 * the [RunContext] its factory was given.
 */
class RunContextTest {

    private val log = mutableListOf<String>()

    inner class Door(val number: Int, val run: RunContext, val jammed: Boolean = false) :
        AutoCloseable {
        override fun close() {
            log += "close $number" + (run.failure?.let { " seeing ${it.message}" } ?: "")
            if (jammed) throw IllegalStateException("door $number jammed")
        }
    }

    data class Plain(val n: Int = 0)

    private fun doorSteps() =
        steps({ run: RunContext -> Door(1, run) }) {
            stimulus("I replace the door") { Door(number + 1, run) }
            stimulus("I jam the door") { Door(number, run, jammed = true) }
            stimulus("the door breaks") { throw IllegalStateException("broken") }
        }

    // A lambda factory that takes nothing still picks the zero-argument overload.
    private fun plainSteps() = steps({ Plain() }) { stimulus("nothing happens") { this } }

    private fun run(source: String, vararg definitions: StepDefinitions<*>): Throwable? {
        log.clear()
        val merged = Steps.merge(definitions.map { Steps.bind(it) })
        val plan =
            Plan.plan(Parse.parse("x.md", source), merged.registry(), Reference.emptyWorkspace())
        val contexts = merged.contexts()
        val queued =
            Execute.collectExamples(
                plan,
                Execute.ExecutePorts(
                    Execute.Reporter {},
                    contexts.createContext(),
                    contexts.releaseContext(),
                    null,
                ),
            )
        return runCatching { queued[0].run().run() }.exceptionOrNull()
    }

    @Test
    fun `the last state is closed once when the example passes`() {
        assertNull(run("# X\n\nI replace the door. I replace the door.\n", doorSteps()))
        assertEquals(listOf("close 3"), log)
    }

    @Test
    fun `close sees what failed the example`() {
        val err = run("# X\n\nI replace the door. the door breaks.\n", doorSteps())
        assertEquals("broken", err?.message)
        assertEquals(listOf("close 2 seeing broken"), log)
    }

    @Test
    fun `a close that throws fails a passing example, and is suppressed on a failed one`() {
        val passed = run("# X\n\nI jam the door.\n", doorSteps())
        assertEquals("door 1 jammed", passed?.message)
        assertEquals(listOf(passed), Release.releaseFailures(passed))

        val failed = run("# X\n\nI jam the door. the door breaks.\n", doorSteps())
        assertEquals("broken", failed?.message)
        assertEquals(listOf("door 1 jammed"), failed!!.suppressed.map { it.message })
    }

    @Test
    fun `a state that is not closeable has nothing to release`() {
        assertNull(run("# X\n\nnothing happens.\n", plainSteps()))
    }

    data class Grouped(val group: String?)

    @Test
    fun `the factory receives the group picked for the run, and null without one`() {
        val definitions =
            steps({ run: RunContext -> Grouped(run.group) }) {
                stimulus("nothing happens") { this }
            }
        val file = "RunContextTest.kt"
        val picked = Steps.merge(listOf(Steps.bind(definitions)), "browser").createContext()
        val none = Steps.merge(listOf(Steps.bind(definitions))).createContext()
        assertEquals(Grouped("browser"), (picked.apply(file) as StateBox<*>).value)
        assertEquals(Grouped(null), (none.apply(file) as StateBox<*>).value)
    }
}
