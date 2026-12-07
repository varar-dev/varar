@file:JvmName("HouseSteps")

// Kotlin sibling of house.steps.ts / HouseSteps.java (bundle 31-state-release). The state is a
// data class that implements AutoCloseable: Varar closes the last state when the example ends,
// and the state reads what failed the example from the run context its factory was given
// (ADR 0021).
package dev.varar.kotlin.conformance.bundle31

import dev.varar.kotlin.RunContext
import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

// Every acquire and release, in order, for the last example to read. File scope on purpose: it
// must outlive the examples it records.
private val log = mutableListOf<String>()
private var houses = 0
private var collapseNext = false

/** A door or a window. A jammed one is still logged as released, then throws. */
class Opening(val house: Int, val name: String, private val run: RunContext) : AutoCloseable {
    var jammed = false

    init {
        log += "house $house: acquire $name"
    }

    override fun close() = release(run.failure)

    /** Released seeing [seen]: what failed the example, or null. */
    fun release(seen: Throwable?) {
        log += "house $house: release $name" + (seen?.let { ", seeing: ${it.message}" } ?: "")
        if (jammed) throw IllegalStateException("the $name jammed")
    }
}

/** Closing the house closes the window, then the door — both, even when the window jams. */
data class House(val door: Opening, val window: Opening, val painted: Boolean = false) :
    AutoCloseable {
    // `use` closes the window, then the door, and reports a second failure suppressed on the
    // first.
    override fun close() = door.use { window.use {} }
}

val houseSteps =
    steps({ run: RunContext ->
        val number = ++houses
        val door = Opening(number, "door", run)
        if (collapseNext) {
            collapseNext = false
            // A factory that throws has no state for Varar to close, so it releases what it
            // acquired itself, seeing the error it is about to throw.
            val fell = IllegalStateException("house $number fell down")
            door.release(fell)
            throw fell
        }
        House(door, Opening(number, "window", run))
    }) {
        stimulus("I build a house") { this }
        stimulus("I build a house with a jammed door") { apply { door.jammed = true } }
        stimulus("I build a house with a jammed door and a jammed window") {
            apply {
                door.jammed = true
                window.jammed = true
            }
        }
        // Replaces the state with a new value holding the same openings.
        stimulus("I paint the house") { copy(painted = true) }
        stimulus("The next house falls down while it is built") { apply { collapseNext = true } }
        stimulus("The roof falls in") { throw IllegalStateException("the roof fell in") }
        sensor("The house has {int} openings") { _: Int -> listOf(door, window).size }
        sensor("The log reads:") { _: String -> log.joinToString("\n") + "\n" }
    }
