@file:JvmName("NothingSteps")

// Kotlin sibling of nothing.steps.ts / NothingSteps.java
// (bundle 27-stimulus-returns-nothing).
package dev.varar.kotlin.conformance.bundle27

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class Ctx(val a: Int = 0)

// A Kotlin stimulus is `C.() -> C`, so it cannot return "nothing": the
// unchanged state is `this`. The golden is the same either way (#171).
val steps = steps(::Ctx) {
    stimulus("I set a to 1") { Ctx(a = 1) }
    stimulus("I change nothing") { this }
    sensor("Then a is {int}") { _: Int -> a }
}
