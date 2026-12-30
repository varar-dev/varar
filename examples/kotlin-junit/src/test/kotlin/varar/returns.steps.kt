@file:JvmName("ReturnsSteps")

package varar

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus
import examples.Order
import examples.Pharmacy

data class ReturnsCtx(
    val pharmacy: Pharmacy = Pharmacy(),
    val item: String = "",
    val order: Order = Order("", 0),
)

val returnsSteps =
    steps(::ReturnsCtx) {
        stimulus("pharmacy has {int} boxes of {word} in stock") { count: Int, item: String ->
            pharmacy.addStock(item, count)
            copy(item = item)
        }
        stimulus("orders {int} box") { quantity: Int ->
            copy(order = pharmacy.placeOrder(item, quantity))
        }
        stimulus("returns it unopened") {
            pharmacy.returnOrder(order)
            this
        }
        sensor("gets her money back") {
            if (!pharmacy.isRefunded(order)) throw AssertionError("expected a refund")
            null
        }
        sensor("pharmacy has {int} boxes left") { _: Int -> pharmacy.stockOf(item) }
    }
