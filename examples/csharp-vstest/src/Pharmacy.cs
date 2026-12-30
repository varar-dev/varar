namespace Varar.Example;

public sealed record Order(string Item, int Quantity);

// The code under test for returns.md.
public sealed class Pharmacy
{
    private readonly Dictionary<string, int> _stock = [];
    private readonly HashSet<Order> _refunded = [];

    public void AddStock(string item, int count)
    {
        _stock[item] = StockOf(item) + count;
    }

    public int StockOf(string item) => _stock.GetValueOrDefault(item);

    public Order PlaceOrder(string item, int quantity)
    {
        AddStock(item, -quantity);
        return new Order(item, quantity);
    }

    public void ReturnOrder(Order order)
    {
        _refunded.Add(order);
    }

    public bool IsRefunded(Order order) => _refunded.Contains(order);
}
