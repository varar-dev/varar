package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.management.ManagementFactory;
import java.lang.management.ThreadMXBean;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;

/**
 * Parsing and planning an oath must cost time proportional to its length. Taking each span by
 * walking the source from its first character made both quadratic, and nothing noticed until a
 * 107-oath suite spent minutes loading (varar-dev/varar#130). Translated from {@code
 * typescript/packages/core/tests/scaling.test.ts}.
 *
 * <p>The check never reads a number of milliseconds. It gives the same amount of text to both sides
 * — one long oath, and the same number of lines as many short ones — and compares the CPU time each
 * takes. Linear work costs the two about the same; quadratic work costs the long oath {@code
 * COPIES} times more. Both sides run for about as long and allocate about as much, and they are
 * measured in turns, so a busy machine, the garbage collector and the JIT weigh on both alike; CPU
 * time leaves out the time spent waiting for a core. The bound sits between 1× and {@code COPIES}×
 * with a factor of three or more to spare on either side.
 */
class ScalingTest {

    private static final int SHORT_LINES = 200;
    private static final int COPIES = 16;
    private static final double BOUND = 5;
    private static final int ROUNDS = 7;

    private static final ThreadMXBean THREADS = ManagementFactory.getThreadMXBean();

    private static String oath(int lines) {
        List<String> out = new ArrayList<>(List.of("# Rules", ""));
        for (int i = 0; i < lines; i++) {
            if (i % 20 == 0) out.addAll(List.of("", "## Rule " + i, ""));
            if (i % 4 == 3) {
                out.addAll(
                        List.of("", "| role | page | ok |", "|---|---|---|", "| r" + i + " | p" + i + " | yes |", ""));
            } else {
                out.add("- A user with role r" + i + " opens the page p" + i + ". Then the title is visible 😀.");
            }
        }
        return String.join("\n", out) + "\n";
    }

    private static long cpuNanos(Runnable work) {
        long start = THREADS.getCurrentThreadCpuTime();
        work.run();
        return THREADS.getCurrentThreadCpuTime() - start;
    }

    @Test
    @Timeout(600)
    void isLinearInTheLengthOfTheOath() {
        Registry registry = Registry.createRegistry();
        registry = Registry.addStep(
                registry, "a user with role {word} opens the page {word}", "Steps.java", 1, null, null);
        registry = Registry.addStep(registry, "the title is visible 😀", "Steps.java", 2, null, null);
        Registry steps = registry;
        String shortOath = oath(SHORT_LINES);
        String longOath = oath(SHORT_LINES * COPIES);
        Runnable manyShort = () -> {
            for (int i = 0; i < COPIES; i++) run(shortOath, steps);
        };
        Runnable oneLong = () -> run(longOath, steps);

        // Warm up both (and the JIT) before measuring either.
        for (int i = 0; i < 2; i++) {
            manyShort.run();
            oneLong.run();
        }
        long shortNanos = Long.MAX_VALUE;
        long longNanos = Long.MAX_VALUE;
        for (int i = 0; i < ROUNDS; i++) {
            shortNanos = Math.min(shortNanos, cpuNanos(manyShort));
            longNanos = Math.min(longNanos, cpuNanos(oneLong));
        }
        double ratio = (double) longNanos / Math.max(shortNanos, 1);
        assertTrue(
                ratio < BOUND,
                COPIES + " oaths of " + SHORT_LINES + " lines: " + shortNanos / 1e6 + " ms CPU; one of "
                        + SHORT_LINES * COPIES + ": " + longNanos / 1e6 + " ms CPU");
    }

    private static void run(String source, Registry registry) {
        Plan.ExecutionPlan planned = Plan.plan(Parse.parse("rules.md", source), registry, Reference.emptyWorkspace());
        // Guard the test itself: the oath must be matching steps, not skipping them.
        assertFalse(planned.examples().isEmpty());
    }
}
