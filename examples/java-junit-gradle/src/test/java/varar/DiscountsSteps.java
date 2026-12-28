package varar;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import examples.Store;

public final class DiscountsSteps implements StepDefinitions<DiscountsSteps.Ctx> {

    record Ctx(Store store, String code, String outcome) implements State {}

    @Override
    public void register(Steps<Ctx> s) {
        s.state(() -> new Ctx(new Store(), "", ""));

        s.stimulus("orders with {word}", (Ctx ctx, String code) -> new Ctx(ctx.store(), code, ctx.store().order(code)));
        s.stimulus("cancels the order", (Ctx ctx) -> {
            ctx.store().cancel(ctx.code());
            return ctx;
        });
        s.sensor("the code is {word}.", (Ctx ctx, String expected) -> ctx.outcome());
    }
}
