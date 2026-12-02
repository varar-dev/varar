@file:JvmName("MatchingSteps")

// Kotlin sibling of matching.steps.ts / MatchingSteps.java
// (bundle 26-partial-table-records).
package dev.varar.kotlin.conformance.bundle26

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import kotlin.math.abs

// How far apart the two days are decides the verdict: the same day is high,
// up to two days medium, three days low, and beyond that no match.
private fun verdict(paid: String, posted: String): String {
    val days = abs(posted.toInt() - paid.toInt())
    return when {
        days == 0 -> "high"
        days <= 2 -> "medium"
        days == 3 -> "low"
        else -> "no match"
    }
}

val steps = steps {
    // A whole-table check that returns records with only the column it computes
    // (#114): the inputs and the "why" column are for people, and are not checked.
    sensor("Each pair below is judged on its days alone:") { rows: List<List<String>> ->
        rows.drop(1).map { mapOf("verdict" to verdict(it[0], it[1])) }
    }

    // A misspelt key names no column, so it is a shape error rather than a row
    // that silently checks nothing.
    sensor("Each pair below is judged with a typo:") { rows: List<List<String>> ->
        rows.drop(1).map { mapOf("verdcit" to "high") }
    }
}
