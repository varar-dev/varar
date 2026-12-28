using Varar;
using Varar.Core;

namespace Varar.Example;

public static class DiscountsSteps
{
    private sealed record Ctx(Store Store, string Code, string Outcome) : Value;

    public static void Register(Steps s)
    {
        s.State(() => new Ctx(new Store(), "", ""));

        s.Stimulus("orders with {word}", (state, code) =>
        {
            var ctx = (Ctx)state;
            return ctx with { Code = code.AsString(), Outcome = ctx.Store.Order(code.AsString()) };
        });

        s.Stimulus("cancels the order", state =>
        {
            var ctx = (Ctx)state;
            ctx.Store.Cancel(ctx.Code);
            return ctx;
        });

        s.Sensor("the code is {word}.", (state, expected) => Value.Of(((Ctx)state).Outcome));
    }
}
