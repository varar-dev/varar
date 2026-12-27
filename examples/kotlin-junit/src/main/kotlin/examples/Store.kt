package examples

class Store {
    private val orders = mutableSetOf<String>()
    private val usedCodes = mutableSetOf<String>()

    fun order(code: String): String {
        if (code in usedCodes) return "rejected"
        usedCodes.add(code)
        orders.add(code)
        return "accepted"
    }

    fun cancel(code: String) {
        orders.remove(code)
    }
}
