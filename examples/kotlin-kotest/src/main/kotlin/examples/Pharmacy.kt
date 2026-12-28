package examples

data class Order(val item: String, val quantity: Int)

class Pharmacy {
    private val stock = mutableMapOf<String, Int>()
    private val refunded = mutableSetOf<Order>()

    fun addStock(item: String, count: Int) {
        stock[item] = stockOf(item) + count
    }

    fun stockOf(item: String): Int = stock[item] ?: 0

    fun placeOrder(item: String, quantity: Int): Order {
        addStock(item, -quantity)
        return Order(item, quantity)
    }

    fun returnOrder(order: Order) {
        refunded.add(order)
    }

    fun isRefunded(order: Order): Boolean = order in refunded
}
