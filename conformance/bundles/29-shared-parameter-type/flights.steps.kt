@file:JvmName("FlightsSteps")

// Kotlin sibling of flights.steps.ts / FlightsSteps.java (bundle
// 29-shared-parameter-type). Uses {airport}, which places.steps.kt declares.
// Parameter types live in one registry for the whole project, so the name
// resolves here — and this file loads FIRST (bundles load their step files in
// name order), so the bundle also pins that a type may be declared after the
// steps that use it.
package dev.varar.kotlin.conformance.bundle29

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class FlightsCtx(val dest: String? = null)

val flightsSteps =
    steps(::FlightsCtx) {
        stimulus("I fly to {airport}") { dest: String -> copy(dest = dest) }
        // The trailing "." is matched literally, so {word} captures just the code.
        sensor("The destination code is {word}.") { _: String -> dest }
    }
