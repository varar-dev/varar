package example

type Order struct {
	Item     string
	Quantity int
}

// Pharmacy is the code under test for returns.md.
type Pharmacy struct {
	stock    map[string]int
	refunded map[Order]bool
}

func NewPharmacy() *Pharmacy {
	return &Pharmacy{stock: map[string]int{}, refunded: map[Order]bool{}}
}

func (p *Pharmacy) AddStock(item string, count int) {
	p.stock[item] += count
}

func (p *Pharmacy) StockOf(item string) int {
	return p.stock[item]
}

func (p *Pharmacy) PlaceOrder(item string, quantity int) Order {
	p.AddStock(item, -quantity)
	return Order{Item: item, Quantity: quantity}
}

func (p *Pharmacy) ReturnOrder(order Order) {
	p.refunded[order] = true
}

func (p *Pharmacy) IsRefunded(order Order) bool {
	return p.refunded[order]
}
