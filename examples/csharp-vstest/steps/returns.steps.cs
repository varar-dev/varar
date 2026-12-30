using Varar;
using Varar.Core;

namespace Varar.Example;

public static class ReturnsSteps
{
    private sealed record Ctx(Pharmacy Pharmacy, string Item, Order Order) : Value;

    public static void Register(Steps s)
    {
        s.State(() => new Ctx(new Pharmacy(), "", new Order("", 0)));

        s.Stimulus("pharmacy has {int} boxes of {word} in stock", (state, count, item) =>
        {
            var ctx = (Ctx)state;
            ctx.Pharmacy.AddStock(item.AsString(), (int)count.AsInt());
            return ctx with { Item = item.AsString() };
        });

        s.Stimulus("orders {int} box", (state, quantity) =>
        {
            var ctx = (Ctx)state;
            return ctx with { Order = ctx.Pharmacy.PlaceOrder(ctx.Item, (int)quantity.AsInt()) };
        });

        s.Stimulus("returns it unopened", state =>
        {
            var ctx = (Ctx)state;
            ctx.Pharmacy.ReturnOrder(ctx.Order);
            return ctx;
        });

        s.Sensor("gets her money back", state =>
        {
            var ctx = (Ctx)state;
            if (!ctx.Pharmacy.IsRefunded(ctx.Order))
            {
                throw new HandlerException("expected a refund");
            }

            return null;
        });

        s.Sensor("pharmacy has {int} boxes left", (state, expected) =>
        {
            var ctx = (Ctx)state;
            return Value.Of(ctx.Pharmacy.StockOf(ctx.Item));
        });
    }
}
