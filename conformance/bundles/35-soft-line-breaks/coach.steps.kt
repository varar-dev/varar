@file:JvmName("CoachSteps")

// Kotlin sibling of coach.steps.ts / CoachSteps.java (bundle 35-soft-line-breaks).
// A soft line break reads as a space: these steps match across wrapped lines,
// and a {string} that wraps captures its words joined by one space.
package dev.varar.kotlin.conformance.bundle35

import dev.varar.kotlin.stimulus
import dev.varar.kotlin.steps
import dev.varar.kotlin.sensor

data class Ctx(val coach: String = "")

val steps = steps(::Ctx) {
    stimulus("agent joins with the agent link as {string}") { coach: String -> copy(coach = coach) }
    sensor("the coach is {string}") { _: String -> coach }
}
