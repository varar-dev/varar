typedef Order = ({String item, int quantity});

class Pharmacy {
  final _stock = <String, int>{};
  final _refunded = <Order>{};

  void addStock(String item, int count) {
    _stock[item] = stockOf(item) + count;
  }

  int stockOf(String item) => _stock[item] ?? 0;

  Order placeOrder(String item, int quantity) {
    addStock(item, -quantity);
    return (item: item, quantity: quantity);
  }

  void returnOrder(Order order) {
    _refunded.add(order);
  }

  bool isRefunded(Order order) => _refunded.contains(order);
}
