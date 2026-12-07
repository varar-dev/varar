@file:JvmName("PlacesSteps")

// Declares {airport} (lowercasing parse) for every step file; flights.steps.kt
// uses it. See OathSpecSharedParamTest.
package dev.varar.kotest.fixtures.shared

import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class PlacesCtx(val checkedInAt: String? = null)

val placesSteps =
    steps(::PlacesCtx) {
        param("airport", Regex("[A-Z]{3}")) { captures -> captures[0].lowercase() }
        stimulus("I check in at {airport}") { checkedInAt: String ->
            copy(checkedInAt = checkedInAt)
        }
    }
