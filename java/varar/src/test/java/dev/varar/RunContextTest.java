package dev.varar;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;

import dev.varar.core.Execute;
import dev.varar.core.Parse;
import dev.varar.core.Plan;
import dev.varar.core.Reference;
import dev.varar.core.Release;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;

/**
 * ADR 0021, the type-level mechanism: a state that implements {@link AutoCloseable} is closed when
 * the example ends — the last one, the one the last stimulus returned — and reads what failed the
 * example from the {@link RunContext} its factory was given. Port of {@code
 * typescript/packages/varar/tests/run-context.test.ts}.
 */
class RunContextTest {

    private static final List<String> LOG = new ArrayList<>();

    record Door(int number, RunContext run, boolean jammed) implements State, AutoCloseable {
        @Override
        public void close() {
            LOG.add("close " + number
                    + run.failure().map(f -> " seeing " + f.getMessage()).orElse(""));
            if (jammed) throw new IllegalStateException("door " + number + " jammed");
        }
    }

    static final class DoorSteps implements StepDefinitions<Door> {
        @Override
        public void register(Steps<Door> s) {
            s.state(run -> new Door(1, run, false));
            s.stimulus("I replace the door", (Door d) -> new Door(d.number() + 1, d.run(), false));
            s.stimulus("I jam the door", (Door d) -> new Door(d.number(), d.run(), true));
            s.stimulus("the door breaks", (Door d) -> {
                throw new IllegalStateException("broken");
            });
        }
    }

    /** A state with no run context: the zero-argument factory still works. */
    record Plain(int n) implements State {}

    static final class PlainSteps implements StepDefinitions<Plain> {
        @Override
        public void register(Steps<Plain> s) {
            s.state(() -> new Plain(0));
            s.stimulus("nothing happens", (Plain p) -> p);
        }
    }

    private static Throwable run(String source) {
        return run(source, new DoorSteps());
    }

    private static Throwable run(String source, StepDefinitions<?> definitions) {
        LOG.clear();
        Steps.Merged merged = Steps.merge(List.of(Steps.bind(definitions)));
        Plan.ExecutionPlan plan = Plan.plan(Parse.parse("x.md", source), merged.registry(), Reference.emptyWorkspace());
        Execute.StateContexts contexts = merged.contexts();
        List<Execute.QueuedExample> queued = Execute.collectExamples(
                plan, new Execute.ExecutePorts(d -> {}, contexts.createContext(), contexts.releaseContext(), null));
        try {
            queued.get(0).run().run();
            return null;
        } catch (Throwable t) {
            return t;
        }
    }

    @Test
    void theLastStateIsClosedOnceWhenTheExamplePasses() {
        assertNull(run("# X\n\nI replace the door. I replace the door.\n"));
        assertEquals(List.of("close 3"), LOG);
    }

    @Test
    void closeSeesWhatFailedTheExample() {
        Throwable err = run("# X\n\nI replace the door. the door breaks.\n");
        assertEquals("broken", err.getMessage());
        assertEquals(List.of("close 2 seeing broken"), LOG);
    }

    @Test
    void aCloseThatThrowsFailsAPassingExampleWithThatError() {
        Throwable err = run("# X\n\nI jam the door.\n");
        assertEquals("door 1 jammed", err.getMessage());
        assertEquals(List.of(err), Release.releaseFailures(err));
    }

    @Test
    void aCloseThatThrowsIsSuppressedOnTheExamplesOwnFailure() {
        Throwable err = run("# X\n\nI jam the door. the door breaks.\n");
        assertEquals("broken", err.getMessage());
        assertEquals(1, err.getSuppressed().length);
        assertEquals("door 1 jammed", err.getSuppressed()[0].getMessage());
    }

    @Test
    void aCloseThatSuppressedASecondErrorReportsBoth() {
        IllegalStateException first = new IllegalStateException("window jammed");
        IllegalStateException second = new IllegalStateException("door jammed");
        first.addSuppressed(second);
        List<Throwable> errors = Steps.close((AutoCloseable) () -> {
            throw first;
        });
        assertEquals(2, errors.size());
        assertSame(first, errors.get(0));
        assertSame(second, errors.get(1));
    }

    @Test
    void aCloseWhoseSuppressedErrorSuppressedAnotherReportsAllThree() {
        IllegalStateException first = new IllegalStateException("window jammed");
        IllegalStateException second = new IllegalStateException("door jammed");
        IllegalStateException third = new IllegalStateException("lock jammed");
        second.addSuppressed(third);
        first.addSuppressed(second);
        List<Throwable> errors = Steps.close((AutoCloseable) () -> {
            throw first;
        });
        assertEquals(List.of(first, second, third), errors);
    }

    @Test
    void aZeroArgumentFactoryStillWorks() {
        assertNull(run("# X\n\nnothing happens.\n", new PlainSteps()));
        assertEquals(List.of(), LOG);
    }

    @Test
    void aStateThatIsNotCloseableHasNothingToRelease() {
        assertEquals(List.of(), Steps.close(new Plain(0)));
    }

    /** A state that remembers the group its factory was handed (ADR 0020). */
    record Grouped(Optional<String> group) implements State {}

    static final class GroupedSteps implements StepDefinitions<Grouped> {
        @Override
        public void register(Steps<Grouped> s) {
            s.state(run -> new Grouped(run.group()));
            s.stimulus("nothing happens", (Grouped g) -> g);
        }
    }

    @Test
    void theFactoryReceivesTheGroupPickedForTheRunAndNothingWithoutOne() {
        Steps.Merged picked = Steps.merge(List.of(Steps.bind(new GroupedSteps())), "browser");
        Steps.Merged none = Steps.merge(List.of(Steps.bind(new GroupedSteps())));
        String file = "RunContextTest.java";
        assertEquals(Optional.of("browser"), ((Grouped) picked.createContext().apply(file)).group());
        assertEquals(Optional.empty(), ((Grouped) none.createContext().apply(file)).group());
    }
}
