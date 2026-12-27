@file:JvmName("TotalSteps")

// Kotlin sibling of total.steps.ts / TotalSteps.java (bundle 36-example-without-sensor).
// An example in which only `I add` matches has no sensor.
package dev.varar.kotlin.conformance.bundle36

import dev.varar.kotlin.stimulus
import dev.varar.kotlin.steps
import dev.varar.kotlin.sensor

data class Ctx(val total: Int = 0)

val steps = steps(::Ctx) {
    stimulus("I add {int}") { n: Int ->
        if (n >= 1000) throw IllegalStateException("$n is too much")
        copy(total = total + n)
    }
    sensor("The total is {int}") { n: Int -> total }
    sensor("I add amount and expect total") { row: Map<String, String> ->
        val amount = row.getValue("amount")
        mapOf("amount" to amount, "total" to (total + amount.toInt()).toString())
    }
}
