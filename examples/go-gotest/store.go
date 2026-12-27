package example

// Store is the code under test for discounts.md.
type Store struct {
	orders    map[string]bool
	usedCodes map[string]bool
}

func NewStore() *Store {
	return &Store{orders: map[string]bool{}, usedCodes: map[string]bool{}}
}

func (s *Store) Order(code string) string {
	if s.usedCodes[code] {
		return "rejected"
	}
	s.usedCodes[code] = true
	s.orders[code] = true
	return "accepted"
}

func (s *Store) Cancel(code string) {
	delete(s.orders, code)
}
