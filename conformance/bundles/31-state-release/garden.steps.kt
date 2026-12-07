@file:JvmName("GardenSteps")

// Kotlin sibling of garden.steps.ts / GardenSteps.java (bundle 31-state-release): a second step
// file, created after the house in its example, so released before it. Its gate jams, and the
// order of the example's release failures shows which was released first.
package dev.varar.kotlin.conformance.bundle31

import dev.varar.kotlin.steps

class Gate : AutoCloseable {
    var jammed = false

    override fun close() {
        if (jammed) throw IllegalStateException("the gate jammed")
    }
}

data class Garden(val gate: Gate = Gate()) : AutoCloseable {
    override fun close() = gate.close()
}

val gardenSteps =
    steps(::Garden) { stimulus("I plant a garden with a jammed gate") { apply { gate.jammed = true } } }
