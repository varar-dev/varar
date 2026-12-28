namespace Varar.Example;

// The code under test for discounts.md.
public sealed class Store
{
    private readonly HashSet<string> _orders = [];
    private readonly HashSet<string> _usedCodes = [];

    public string Order(string code)
    {
        if (_usedCodes.Contains(code))
        {
            return "rejected";
        }
        _usedCodes.Add(code);
        _orders.Add(code);
        return "accepted";
    }

    public void Cancel(string code)
    {
        _orders.Remove(code);
    }
}
