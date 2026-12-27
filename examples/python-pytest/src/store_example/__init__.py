class Store:
    def __init__(self):
        self._orders = set()
        self._used_codes = set()

    def order(self, code):
        if code in self._used_codes:
            return "rejected"
        self._used_codes.add(code)
        self._orders.add(code)
        return "accepted"

    def cancel(self, code):
        self._orders.discard(code)
