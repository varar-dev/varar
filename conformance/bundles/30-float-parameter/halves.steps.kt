@file:JvmName("HalvesSteps")

// Kotlin sibling of halves.steps.ts (bundle 30-float-parameter). The built-in
// {float}: a whole number, a negative fraction and an exponent all match it,
// and arrive as Float.
package dev.varar.kotlin.conformance.bundle30

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps

val steps = steps {
    sensor("Half of {float} is {float}.") { x: Float -> listOf(x, x / 2) }
}
