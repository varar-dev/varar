package dev.varar;

import java.util.Optional;

/**
 * What a state factory may receive: the run context of one example (ADR 0021).
 *
 * <p>A state that acquires something — a server, a browser page, a database connection —
 * implements {@link AutoCloseable}, and Varar closes the <em>last</em> state (the one the last
 * stimulus returned) when the example ends, whatever happened. A state that wants to know how the
 * example went keeps the context its factory was given and reads {@link #failure()} in {@code
 * close()}:
 *
 * <pre>{@code
 * record Browser(Page page, RunContext run) implements State, AutoCloseable {
 *     public void close() {
 *         run.failure().ifPresent(f -> page.screenshot("failure.png"));
 *         page.close();
 *     }
 * }
 *
 * s.state(run -> new Browser(openPage(), run));
 * }</pre>
 */
public interface RunContext {

    /**
     * What failed the example — the thrown error, or the mismatch error for a sensor. Empty while
     * the example runs and when it passed; set before any state is closed, so {@code close()} can
     * capture evidence (a screenshot, a server log). Read-only: looking cannot change the verdict.
     */
    Optional<Throwable> failure();

    /**
     * The group picked for this run with {@code VARAR_GROUP} (ADR 0020), or empty when none was:
     * every example runs. One switch can then drive both which examples run and which driver the
     * state is assembled from:
     *
     * <pre>{@code
     * s.state(run -> new Library(openDriver(run.group().orElse("direct"))));
     * }</pre>
     */
    Optional<String> group();
}
