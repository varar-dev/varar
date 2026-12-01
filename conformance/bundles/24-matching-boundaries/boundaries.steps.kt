@file:JvmName("BoundariesSteps")

// Kotlin sibling of boundaries.steps.ts / boundaries.steps.py /
// BoundariesSteps.java (bundle 24-matching-boundaries).
package dev.varar.kotlin.conformance.bundle24

import dev.varar.kotlin.stimulus
import dev.varar.kotlin.steps

class Ctx

val steps = steps(::Ctx) {
    // `kg` is glued to the parameter: in a sentence it is part of the word `5kg`.
    stimulus("it weighs {int}kg") { n: Int -> this }

    // `(s)` may be absent, so the sentence's word is `cucumber` or `cucumbers`.
    stimulus("I have {int} cucumber(s) in my belly") { n: Int -> this }

    // Only one of `red` and `green` is ever in the sentence.
    stimulus("the light is red/green") { this }

    // Matches inside `blog in`: an expression is not anchored to word boundaries.
    stimulus("log in") { this }

    stimulus("the café serves {int} crêpes today") { n: Int -> this }

    // No word at all to recognise it by.
    stimulus("{int}%") { n: Int -> this }
}
