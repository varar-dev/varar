@file:JvmName("TotalSteps")

// Kotlin sibling of total.steps.ts / TotalSteps.java (bundle 32-tag-comments).
// Tags change what is selected, never what runs: these steps only add up.
package dev.varar.kotlin.conformance.bundle32

import dev.varar.kotlin.stimulus
import dev.varar.kotlin.steps
import dev.varar.kotlin.sensor

data class Ctx(val total: Int = 0)

val steps = steps(::Ctx) {
    stimulus("I add {int}") { n: Int -> copy(total = total + n) }
    sensor("The total is {int}") { n: Int -> total }
    sensor("I add amount and expect total") { row: Map<String, String> ->
        val amount = row.getValue("amount")
        mapOf("amount" to amount, "total" to (total + amount.toInt()).toString())
    }
}
