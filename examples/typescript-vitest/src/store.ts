export class Store {
  readonly #orders = new Set<string>()
  readonly #usedCodes = new Set<string>()

  order(code: string): 'accepted' | 'rejected' {
    if (this.#usedCodes.has(code)) return 'rejected'
    this.#usedCodes.add(code)
    this.#orders.add(code)
    return 'accepted'
  }

  cancel(code: string): void {
    this.#orders.delete(code)
  }
}
