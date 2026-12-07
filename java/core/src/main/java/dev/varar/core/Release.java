package dev.varar.core;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;

/**
 * Errors raised while releasing an example's state (ADR 0021) — port of {@code
 * typescript/packages/core/src/release.ts}. A release error is reported IN ADDITION to what
 * happened in the example, never instead of it, the way try-with-resources reports a {@code
 * close()} that throws:
 *
 * <ul>
 *   <li>the example failed: its failure is thrown as before, with every release error added to it
 *       as a {@linkplain Throwable#addSuppressed suppressed exception};
 *   <li>the example passed: it fails with the first release error, every further one suppressed
 *       on it.
 * </ul>
 *
 * <p>Either way the release errors are also remembered beside the thrown exception (a side table,
 * as {@link FailureAnchor} does for the anchor: a {@link Throwable} takes no extra fields), so a
 * run result can list them separately from the example's own {@code failure} — and tell an
 * example whose steps all passed, and which failed only because a release threw, from one whose
 * step failed.
 */
public final class Release {

    private Release() {}

    private record Attached(List<Throwable> errors, boolean releaseOnly) {}

    /** Weak keys, so remembering never keeps an exception alive; synchronized for parallel runs. */
    private static final Map<Throwable, Attached> ATTACHED = Collections.synchronizedMap(new WeakHashMap<>());

    /**
     * What the executor throws for an example whose release raised {@code errors} (non-empty).
     * {@code failure} is what failed the example's steps, or {@code null} when they passed.
     */
    static Throwable report(Throwable failure, List<Throwable> errors) {
        Throwable thrown = failure != null ? failure : errors.get(0);
        for (Throwable e : errors) suppress(thrown, e);
        ATTACHED.put(thrown, new Attached(List.copyOf(errors), failure == null));
        return thrown;
    }

    /**
     * Adds {@code e} as suppressed on {@code on}, unless it is already shown there: {@code on}
     * itself, or suppressed on it at any depth (a {@code close()} that used try-with-resources
     * reports its second error suppressed on its first).
     */
    private static void suppress(Throwable on, Throwable e) {
        if (!shows(on, e)) on.addSuppressed(e);
    }

    private static boolean shows(Throwable on, Throwable e) {
        if (on == e) return true;
        for (Throwable s : on.getSuppressed()) {
            if (shows(s, e)) return true;
        }
        return false;
    }

    /**
     * The release errors an example reported, in the order they were raised: empty when releasing
     * its state raised nothing (or {@code error} never came out of an example).
     */
    public static List<Throwable> releaseFailures(Throwable error) {
        Attached a = error == null ? null : ATTACHED.get(error);
        return a == null ? List.of() : a.errors();
    }

    /**
     * True when {@code error} is what an example whose steps all passed threw because releasing its
     * state failed: it then has no {@code failure} of its own, only release failures.
     */
    public static boolean isReleaseOnly(Throwable error) {
        Attached a = error == null ? null : ATTACHED.get(error);
        return a != null && a.releaseOnly();
    }

    /** An error's message, or its string form when it has none. */
    public static String messageOf(Throwable error) {
        return error.getMessage() != null ? error.getMessage() : String.valueOf(error);
    }
}
