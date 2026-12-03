@file:JvmName("AmbiguousSteps")

package dev.varar.kotest.fixtures

import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class AmbiguousCtx(val cukes: Int = 0)

/** Two expressions that both match "I have 5 cukes" — an `ambiguous-match` plan diagnostic. */
val ambiguousSteps =
    steps(::AmbiguousCtx) {
        stimulus("I have {int} cukes") { n: Int -> copy(cukes = n) }
        stimulus("I have 5 cukes") { copy(cukes = 5) }
    }
