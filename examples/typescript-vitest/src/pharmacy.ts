export type Order = { readonly item: string; readonly quantity: number }

export class Pharmacy {
  readonly #stock = new Map<string, number>()
  readonly #refunded = new Set<Order>()

  addStock(item: string, count: number): void {
    this.#stock.set(item, this.stockOf(item) + count)
  }

  stockOf(item: string): number {
    return this.#stock.get(item) ?? 0
  }

  placeOrder(order: Order): Order {
    this.addStock(order.item, -order.quantity)
    return order
  }

  returnOrder(order: Order): void {
    this.#refunded.add(order)
  }

  isRefunded(order: Order): boolean {
    return this.#refunded.has(order)
  }
}
