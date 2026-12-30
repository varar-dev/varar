@file:JvmName("BarChartSteps")

package varar

import dev.varar.kotlin.Image
import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus
import examples.barChart

data class Chart(val sales: List<Int> = emptyList())

val barChartSteps =
    steps(::Chart) {
        stimulus("Sales were {int}, {int} and {int}") { a: Int, b: Int, c: Int ->
            Chart(listOf(a, b, c))
        }

        // The image after the sentence is this sensor's one slot: it returns the chart it drew,
        // and the comparator registered for SVG decides whether it is the one in the oath.
        sensor("The chart looks like this:") { _: Image -> barChart(sales) }
    }
