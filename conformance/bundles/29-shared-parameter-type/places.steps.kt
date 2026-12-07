@file:JvmName("PlacesSteps")

// Kotlin sibling of places.steps.ts / PlacesSteps.java (bundle
// 29-shared-parameter-type). Declares {airport} once, for every step file: IATA
// code, lowercased by the parse function. flights.steps.kt asserts the
// lowercasing (the .md says "osl"), so the parse function declared HERE must
// run for a step THERE.
package dev.varar.kotlin.conformance.bundle29

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class PlacesCtx(val checkedInAt: String? = null)

val placesSteps =
    steps(::PlacesCtx) {
        param("airport", Regex("[A-Z]{3}")) { captures -> captures[0].lowercase() }
        stimulus("I check in at {airport}") { checkedInAt: String ->
            copy(checkedInAt = checkedInAt)
        }
        // Runs after flights.steps.kt has written its own state. Each step file
        // has its own state, so this one still holds the check-in; a harness
        // that shared one state between step files would have lost it, and
        // this sensor fails.
        sensor("I checked in at {airport}") { _: String -> checkedInAt }
    }
