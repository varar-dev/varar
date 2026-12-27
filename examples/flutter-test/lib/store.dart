class Store {
  final _orders = <String>{};
  final _usedCodes = <String>{};

  String order(String code) {
    if (_usedCodes.contains(code)) return 'rejected';
    _usedCodes.add(code);
    _orders.add(code);
    return 'accepted';
  }

  void cancel(String code) {
    _orders.remove(code);
  }
}
