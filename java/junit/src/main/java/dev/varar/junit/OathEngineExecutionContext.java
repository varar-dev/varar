package dev.varar.junit;

import java.util.Objects;
import org.junit.platform.engine.EngineExecutionListener;
import org.junit.platform.engine.support.hierarchical.EngineExecutionContext;

/**
 * Per-run state threaded through the var {@link org.junit.platform.engine.TestEngine
 * TestEngine}'s descriptor tree during execution.
 *
 * <p>Carries the real {@link EngineExecutionListener} from the {@code
 * org.junit.platform.engine.ExecutionRequest} that started this run (set once, at
 * construction, by {@link OathTestEngine#createExecutionContext}) — the only place a {@link
 * org.junit.platform.engine.support.hierarchical.Node Node} like {@link OathFileDescriptor} can
 * reach it, since {@code Node} methods never receive the listener directly. (Plan diagnostics
 * do not go through it: each is a failing {@link DiagnosticDescriptor} leaf, ADR 0016.)
 */
final class OathEngineExecutionContext implements EngineExecutionContext {

    private final EngineExecutionListener listener;

    OathEngineExecutionContext(EngineExecutionListener listener) {
        this.listener = Objects.requireNonNull(listener, "listener");
    }

    /** The listener {@code reportingEntryPublished} (and friends) must be called on. */
    EngineExecutionListener listener() {
        return listener;
    }
}
