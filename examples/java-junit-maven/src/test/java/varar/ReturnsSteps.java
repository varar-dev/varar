package varar;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import examples.Pharmacy;

public final class ReturnsSteps implements StepDefinitions<ReturnsSteps.Ctx> {

    record Ctx(Pharmacy pharmacy, String item, Pharmacy.Order order) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(new Pharmacy(), "", null));

        s.stimulus("pharmacy has {int} boxes of {word} in stock", (Ctx ctx, Integer count, String item) -> {
            ctx.pharmacy().addStock(item, count);
            return new Ctx(ctx.pharmacy(), item, ctx.order());
        });
        s.stimulus(
                "orders {int} box",
                (Ctx ctx, Integer quantity) ->
                        new Ctx(ctx.pharmacy(), ctx.item(), ctx.pharmacy().placeOrder(ctx.item(), quantity)));
        s.stimulus("returns it unopened", (Ctx ctx) -> {
            ctx.pharmacy().returnOrder(ctx.order());
            return ctx;
        });
        s.sensor("gets her money back", (Ctx ctx) -> {
            if (!ctx.pharmacy().isRefunded(ctx.order())) throw new AssertionError("expected a refund");
            return null;
        });
        s.sensor(
                "pharmacy has {int} boxes left",
                (Ctx ctx, Integer expected) -> ctx.pharmacy().stockOf(ctx.item()));
    }
}
