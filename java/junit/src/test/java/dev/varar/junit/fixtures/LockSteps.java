package dev.varar.junit.fixtures;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * A state that is closed when its example ends (ADR 0021): closing a jammed lock throws, which the
 * adapter reports beside the example's own outcome.
 */
public final class LockSteps implements StepDefinitions<LockSteps.Lock> {

    public record Lock(boolean jammed) implements State, AutoCloseable {
        @Override
        public void close() {
            if (jammed) throw new IllegalStateException("the lock jammed");
        }
    }

    @Override
    public void register(Steps<Lock> s) {
        s.state(() -> new Lock(false));
        s.stimulus("I jam the lock", (Lock lock) -> new Lock(true));
        s.stimulus("the vault caves in", (Lock lock) -> {
            throw new IllegalStateException("the vault caved in");
        });
    }
}
