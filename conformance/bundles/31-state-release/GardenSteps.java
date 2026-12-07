package dev.varar.conformance.bundle31;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;

/**
 * Java sibling of {@code garden.steps.ts} (bundle {@code 31-state-release}): a second step file,
 * created after the house in its example, so released before it. Its gate jams, and the order of
 * the example's release failures shows which was released first.
 */
public final class GardenSteps implements StepDefinitions<GardenSteps.Garden> {

    static final class Gate implements AutoCloseable {
        private boolean jammed = false;

        void jam() {
            jammed = true;
        }

        @Override
        public void close() {
            if (jammed) throw new IllegalStateException("the gate jammed");
        }
    }

    record Garden(Gate gate) implements State, AutoCloseable {
        @Override
        public void close() {
            gate.close();
        }
    }

    @Override
    public void register(Steps<Garden> s) {
        s.state(() -> new Garden(new Gate()));

        s.stimulus("I plant a garden with a jammed gate", (Garden garden) -> {
            garden.gate().jam();
            return garden;
        });
    }
}
