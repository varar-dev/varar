@file:JvmName("FlightsSteps")

// Uses {airport}, which places.steps.kt declares — and the package wildcard loads
// this file FIRST (name order). See OathSpecSharedParamTest.
package dev.varar.kotest.fixtures.shared

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class FlightsCtx(val dest: String? = null)

val flightsSteps =
    steps(::FlightsCtx) {
        stimulus("I fly to {airport}") { dest: String -> copy(dest = dest) }
        sensor("The destination code is {word}.") { _: String -> dest }
    }
