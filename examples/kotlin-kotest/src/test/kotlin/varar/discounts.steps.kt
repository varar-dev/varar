@file:JvmName("DiscountsSteps")

package varar

import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus
import examples.Store

data class DiscountsCtx(val store: Store = Store(), val code: String = "", val outcome: String = "")

val discountsSteps =
    steps(::DiscountsCtx) {
        stimulus("orders with {word}") { code: String -> copy(code = code, outcome = store.order(code)) }
        stimulus("cancels the order") {
            store.cancel(code)
            this
        }
        sensor("the code is {word}.") { _: String -> outcome }
    }
