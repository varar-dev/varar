package dev.varar.conformance.bundle30;

import dev.varar.RunContext;
import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.ArrayList;
import java.util.List;

/**
 * Java sibling of {@code house.steps.ts} (bundle {@code 30-state-release}). The state is a record
 * that implements {@link AutoCloseable}: Varar closes the last state when the example ends, and
 * the state reads what failed the example from the run context its factory was given (ADR 0021).
 */
public final class HouseSteps implements StepDefinitions<HouseSteps.House> {

    // Every acquire and release, in order, for the last example to read. One per fixture
    // instance, which outlives the examples it records, as module scope does in TypeScript.
    private final List<String> log = new ArrayList<>();
    private int houses = 0;
    private boolean collapseNext = false;

    /** A door or a window. A jammed one is still logged as released, then throws. */
    static final class Opening implements AutoCloseable {
        private final List<String> log;
        private final int house;
        private final String name;
        private final RunContext run;
        private boolean jammed = false;

        Opening(List<String> log, int house, String name, RunContext run) {
            this.log = log;
            this.house = house;
            this.name = name;
            this.run = run;
            log.add("house " + house + ": acquire " + name);
        }

        void jam() {
            jammed = true;
        }

        @Override
        public void close() {
            release(run.failure().orElse(null));
        }

        /** Released seeing {@code seen}: what failed the example, or null. */
        void release(Throwable seen) {
            log.add("house " + house + ": release " + name + (seen == null ? "" : ", seeing: " + seen.getMessage()));
            if (jammed) throw new IllegalStateException("the " + name + " jammed");
        }
    }

    /** Closing the house closes the window, then the door — both, even when the window jams. */
    record House(Opening door, Opening window, boolean painted) implements State, AutoCloseable {
        @Override
        public void close() {
            try (Opening d = door;
                    Opening w = window) {
                // try-with-resources closes w, then d, and reports a second failure suppressed
                // on the first.
            }
        }
    }

    @Override
    public void register(Steps<House> s) {
        s.state(run -> {
            int number = ++houses;
            Opening door = new Opening(log, number, "door", run);
            if (collapseNext) {
                collapseNext = false;
                // A factory that throws has no state for Varar to close, so it releases what it
                // acquired itself, seeing the error it is about to throw.
                IllegalStateException fell = new IllegalStateException("house " + number + " fell down");
                door.release(fell);
                throw fell;
            }
            Opening window = new Opening(log, number, "window", run);
            return new House(door, window, false);
        });

        s.stimulus("I build a house", (House house) -> house);

        s.stimulus("I build a house with a jammed door", (House house) -> {
            house.door().jam();
            return house;
        });

        s.stimulus("I build a house with a jammed door and a jammed window", (House house) -> {
            house.door().jam();
            house.window().jam();
            return house;
        });

        // Replaces the state with a new value holding the same openings.
        s.stimulus("I paint the house", (House house) -> new House(house.door(), house.window(), true));

        s.stimulus("The next house falls down while it is built", (House house) -> {
            collapseNext = true;
            return house;
        });

        s.stimulus("The roof falls in", (House house) -> {
            throw new IllegalStateException("the roof fell in");
        });

        s.sensor("The house has {int} openings", (House house, Integer n) -> List.of(house.door(), house.window())
                .size());

        s.sensor("The log reads:", (House house, String expected) -> String.join("\n", log) + "\n");
    }
}
