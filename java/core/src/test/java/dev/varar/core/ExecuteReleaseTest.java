package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * ADR 0021: the core calls {@code releaseContext} once per created state, after the last step,
 * whatever happened, step files last created first. Port of {@code
 * typescript/packages/core/tests/execute-release.test.ts}.
 */
class ExecuteReleaseTest {

    @FunctionalInterface
    interface Fn0 {
        Object call(Object state);
    }

    private record Call(String file, Object state, Throwable failure) {}

    private static Registry step(Registry r, String expression, String file, Fn0 handler) {
        return Registry.addStep(r, expression, file, 1, handler, StepKind.STIMULUS);
    }

    /** Runs the one example in {@code source}; returns what it threw, or null. */
    private static Throwable runOne(
            String source, Registry registry, Execute.CreateContext create, Execute.ReleaseContext release) {
        Plan.ExecutionPlan p = Plan.plan(Parse.parse("x.md", source), registry, Reference.emptyWorkspace());
        List<Execute.QueuedExample> queued =
                Execute.collectExamples(p, new Execute.ExecutePorts(d -> {}, create, release, null));
        try {
            queued.get(0).run().run();
            return null;
        } catch (Throwable t) {
            return t;
        }
    }

    private static final class Recorder implements Execute.ReleaseContext {
        final List<Call> calls = new ArrayList<>();
        final Map<String, Throwable> errors = new HashMap<>();

        @Override
        public List<Throwable> release(String file, Object state, Throwable failure, Execute.ExampleScope scope) {
            calls.add(new Call(file, state, failure));
            Throwable e = errors.get(file);
            return e == null ? List.of() : List.of(e);
        }
    }

    @Test
    void aPassingExampleReleasesEachCreatedStateLastCreatedFirstWithNoFailure() {
        Registry r = Registry.createRegistry();
        r = step(r, "a", "a.ts", s -> s);
        r = step(r, "b", "b.ts", s -> s);
        Recorder rec = new Recorder();
        Throwable err = runOne("# X\n\na. b.\n", r, (file, scope) -> "state of " + file, rec);
        assertNull(err);
        assertEquals(
                List.of(new Call("b.ts", "state of b.ts", null), new Call("a.ts", "state of a.ts", null)), rec.calls);
    }

    @Test
    void aStepFileWhoseStepsDidNotRunIsNeverCreatedSoNeverReleased() {
        Registry r = Registry.createRegistry();
        r = step(r, "a", "a.ts", s -> {
            throw new IllegalStateException("boom");
        });
        r = step(r, "b", "b.ts", s -> s);
        Recorder rec = new Recorder();
        runOne("# X\n\na. b.\n", r, null, rec);
        assertEquals(List.of("a.ts"), rec.calls.stream().map(Call::file).toList());
    }

    @Test
    void releaseSeesTheFailureAndReceivesTheStateTheLastStimulusReturned() {
        Registry r = Registry.createRegistry();
        r = step(r, "replace", "a.ts", s -> 2);
        r = step(r, "fail", "a.ts", s -> {
            throw new IllegalStateException("boom");
        });
        Recorder rec = new Recorder();
        Throwable err = runOne("# X\n\nreplace. fail.\n", r, (file, scope) -> 1, rec);
        assertEquals("boom", err.getMessage());
        assertEquals(List.of(new Call("a.ts", 2, err)), rec.calls);
    }

    @Test
    void aFactoryThatThrowsFailsItsStepAndItsStepFileIsStillReleased() {
        Registry r = step(Registry.createRegistry(), "a", "a.ts", s -> s);
        Recorder rec = new Recorder();
        Throwable err = runOne(
                "# X\n\na.\n",
                r,
                (file, scope) -> {
                    throw new IllegalStateException("factory failed");
                },
                rec);
        assertEquals("factory failed", err.getMessage());
        assertEquals(List.of(new Call("a.ts", null, err)), rec.calls);
    }

    @Test
    void anExampleWhoseExpectedFailureHappenedPassedSoReleaseSeesNoFailure() {
        Registry r = step(Registry.createRegistry(), "fail", "a.ts", s -> {
            throw new IllegalStateException("boom");
        });
        Recorder rec = new Recorder();
        Throwable err = runOne("# X\n\nfail.\n\n```error\nboom\n```\n", r, (file, scope) -> "s", rec);
        assertNull(err);
        assertEquals(List.of(new Call("a.ts", "s", null)), rec.calls);
    }

    @Test
    void aReleaseErrorFailsAPassingExampleWithTheFirstErrorAndTheRestSuppressedOnIt() {
        Registry r = Registry.createRegistry();
        r = step(r, "a", "a.ts", s -> s);
        r = step(r, "b", "b.ts", s -> s);
        Throwable a = new IllegalStateException("a jammed");
        Throwable b = new IllegalStateException("b jammed");
        Recorder rec = new Recorder();
        rec.errors.put("a.ts", a);
        rec.errors.put("b.ts", b);
        Throwable err = runOne("# X\n\na. b.\n", r, null, rec);
        assertSame(b, err);
        assertArrayEquals(new Throwable[] {a}, err.getSuppressed());
        assertTrue(Release.isReleaseOnly(err));
        assertEquals(List.of(b, a), Release.releaseFailures(err));
    }

    @Test
    void aReleaseErrorRidesBesideAFailedExamplesOwnFailureNeverReplacingIt() {
        Registry r = step(Registry.createRegistry(), "fail", "a.ts", s -> {
            throw new IllegalStateException("boom");
        });
        Throwable err = runOne("# X\n\nfail.\n", r, null, (file, state, failure, scope) -> {
            throw new Exception("jammed");
        });
        assertEquals("boom", err.getMessage());
        assertFalse(Release.isReleaseOnly(err));
        assertEquals(1, Release.releaseFailures(err).size());
        assertEquals("jammed", Release.releaseFailures(err).get(0).getMessage());
        assertEquals(Release.releaseFailures(err), Arrays.asList(err.getSuppressed()));
    }

    @Test
    void oneFailingReleaseDoesNotStopTheOthers() {
        Registry r = Registry.createRegistry();
        r = step(r, "a", "a.ts", s -> s);
        r = step(r, "b", "b.ts", s -> s);
        List<String> released = new ArrayList<>();
        Throwable err = runOne("# X\n\na. b.\n", r, null, (file, state, failure, scope) -> {
            released.add(file);
            throw new IllegalStateException(file + " jammed");
        });
        assertEquals(List.of("b.ts", "a.ts"), released);
        assertEquals(
                List.of("b.ts jammed", "a.ts jammed"),
                Release.releaseFailures(err).stream().map(Throwable::getMessage).toList());
    }

    @Test
    void oneExamplesScopeIsNotAnothers() {
        Registry r = step(Registry.createRegistry(), "a", "a.ts", s -> s);
        Plan.ExecutionPlan p =
                Plan.plan(Parse.parse("x.md", "# X\n\na.\n\n# Y\n\na.\n"), r, Reference.emptyWorkspace());
        List<Execute.ExampleScope> created = new ArrayList<>();
        List<Execute.ExampleScope> released = new ArrayList<>();
        List<Execute.QueuedExample> queued = Execute.collectExamples(
                p,
                new Execute.ExecutePorts(
                        d -> {},
                        (file, scope) -> {
                            created.add(scope);
                            return "s";
                        },
                        (file, state, failure, scope) -> {
                            released.add(scope);
                            return List.of();
                        },
                        null));
        for (Execute.QueuedExample q : queued) q.run().run();
        assertEquals(created, released);
        assertEquals(2, created.size());
        assertTrue(created.get(0) != created.get(1));
    }

    @Test
    void theRunResultSplitsTheExamplesOwnFailureFromItsReleaseFailures() {
        Registry r = step(Registry.createRegistry(), "a", "a.ts", s -> s);
        Recorder rec = new Recorder();
        rec.errors.put("a.ts", new IllegalStateException("the door jammed"));
        Throwable err = runOne("# X\n\na.\n", r, null, rec);
        Failure.ExampleFailures failures = Failure.toExampleFailures(err, "x.md", 3);
        assertNull(failures.failure(), "the steps passed");
        assertEquals(1, failures.releaseFailures().size());
        assertEquals(3, failures.releaseFailures().get(0).line());
        assertEquals("the door jammed", failures.releaseFailures().get(0).message());
    }
}
