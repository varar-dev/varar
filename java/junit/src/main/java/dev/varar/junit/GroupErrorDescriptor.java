package dev.varar.junit;

import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.support.descriptor.AbstractTestDescriptor;
import org.junit.platform.engine.support.hierarchical.Node;

/**
 * A failing leaf for a group the run cannot honour (ADR 0020). Two places add one:
 *
 * <ul>
 *   <li>{@link OathTestEngine#discover}, as the engine's <em>only</em> child, when {@code
 *       VARAR_GROUP} names a group the config does not declare, its selection file is missing, or
 *       a selection file line names no discovered oath — so no example runs at all;
 *   <li>{@link OathFileSelectorResolver}, as a sibling of an oath's examples, named {@code
 *       varar:selection}, when a selection file line of that oath selects nothing — the selection
 *       must not shrink quietly.
 * </ul>
 *
 * <p>The message is in the display name too: Gradle prints only display names, and the run's
 * output must say which group it failed on.
 */
final class GroupErrorDescriptor extends AbstractTestDescriptor implements Node<OathEngineExecutionContext> {

    static final String SEGMENT_TYPE = "group";

    private final String message;

    GroupErrorDescriptor(UniqueId uniqueId, String displayName, TestSource source, String message) {
        super(uniqueId, displayName, source);
        this.message = message;
    }

    @Override
    public Type getType() {
        return Type.TEST;
    }

    @Override
    public OathEngineExecutionContext execute(
            OathEngineExecutionContext context, DynamicTestExecutor dynamicTestExecutor) {
        throw new GroupFailure(message);
    }

    /** Reports the group error as the failure's {@code getMessage()}. */
    static final class GroupFailure extends RuntimeException {
        GroupFailure(String message) {
            super(message, null, false, false);
        }
    }
}
