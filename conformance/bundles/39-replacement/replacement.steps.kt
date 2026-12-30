@file:JvmName("ReplacementSteps")

// Kotlin sibling of replacement.steps.ts / ReplacementSteps.java (bundle
// 39-replacement). Every sensor returns the WRONG value on purpose. The golden
// pins each mismatched cell's `replacement` (ADR 0024): the exact text that
// would make the cell pass, or its absence when the core cannot write one.
package dev.varar.kotlin.conformance.bundle39

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps

class Ctx

val steps = steps(::Ctx) {
    // {mark} has no format, so its text is only a rendering.
    param("mark", Regex("""[A-Z]\d""")) { captures -> captures[0] }

    sensor("The shelf holds {int} books") { _: Int -> 6 }

    sensor("The title is {string}") { _: String -> "Dune's end" }
    sensor("The author is {string}") { _: String -> "the \"other\" Herbert" }
    sensor("The motto is {string}") { _: String -> "\"Fear\" isn't it" }

    sensor("Books of the genre {word} are here") { _: String -> "science" }

    sensor("The shelf mark is {mark}") { _: String -> "B2" }

    sensor("The blurb reads:") { _: String -> "A girl and a sea.\n" }
    sensor("The dedication reads:") { _: String -> "For the planners." }

    // The first row's note would end the cell; the second row's is fine.
    sensor("The catalogue lists:") { _: List<List<String>> ->
        listOf(listOf("Dune", "first | of six"), listOf("Emma", "a classic"))
    }
}
