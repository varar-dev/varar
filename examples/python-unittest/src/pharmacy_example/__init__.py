from dataclasses import dataclass


@dataclass(frozen=True)
class Order:
    item: str
    quantity: int


class Pharmacy:
    def __init__(self):
        self._stock = {}
        self._refunded = set()

    def add_stock(self, item, count):
        self._stock[item] = self.stock_of(item) + count

    def stock_of(self, item):
        return self._stock.get(item, 0)

    def place_order(self, item, quantity):
        self.add_stock(item, -quantity)
        return Order(item, quantity)

    def return_order(self, order):
        self._refunded.add(order)

    def is_refunded(self, order):
        return order in self._refunded
