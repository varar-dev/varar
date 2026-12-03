package dev.varar.junit;

import dev.varar.core.Diagnostics;
import java.util.Locale;
import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.support.descriptor.AbstractTestDescriptor;
import org.junit.platform.engine.support.hierarchical.Node;

/**
 * A failing leaf for one error-severity plan diagnostic — an ambiguous step, an {@code error}
 * fence with no step, or a broken reference block (ADR 0016). These are authoring mistakes that
 * fail the run: such a paragraph plans to no example, so without this leaf the suite would stay
 * green having checked nothing. Added by {@link OathFileSelectorResolver} once per oath, alongside
 * its example leaves, and named and worded as in every other port: display name {@code
 * varar:diagnostic:<code>} (Gradle prints only display names, so the code must be in it), failure
 * message {@code <oathPath>:<line>:<col>: <message>}.
 *
 * <p>Records no run result: {@code .varar/<oath>.json} holds examples only.
 *
 * <p>{@code UniqueId} segment type {@link #SEGMENT_TYPE} ({@code "diagnostic"}), value {@code
 * "<code>-<line>-<col>"} ({@code "-<n>"} appended for the n-th diagnostic at one position).
 */
final class DiagnosticDescriptor extends AbstractTestDescriptor implements Node<OathEngineExecutionContext> {

    static final String SEGMENT_TYPE = "diagnostic";

    private final String message;

    DiagnosticDescriptor(UniqueId uniqueId, TestSource source, String oathPath, Diagnostics.Diagnostic diagnostic) {
        super(uniqueId, displayName(diagnostic), source);
        this.message = message(oathPath, diagnostic);
    }

    /** {@code varar:diagnostic:<code>}, the code in the kebab-case every port uses. */
    static String displayName(Diagnostics.Diagnostic diagnostic) {
        return "varar:diagnostic:" + code(diagnostic);
    }

    static String code(Diagnostics.Diagnostic diagnostic) {
        return diagnostic.code().name().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    /** {@code <oathPath>:<line>:<col>: <message>} — located, so the output says where the mistake is. */
    static String message(String oathPath, Diagnostics.Diagnostic diagnostic) {
        return oathPath + ":" + diagnostic.span().startLine() + ":"
                + diagnostic.span().startCol() + ": " + diagnostic.message();
    }

    @Override
    public Type getType() {
        return Type.TEST;
    }

    @Override
    public OathEngineExecutionContext execute(
            OathEngineExecutionContext context, DynamicTestExecutor dynamicTestExecutor) {
        throw new DiagnosticFailure(message);
    }

    /** Reports the located diagnostic as the failure's {@code getMessage()}. */
    static final class DiagnosticFailure extends RuntimeException {
        DiagnosticFailure(String message) {
            super(message, null, false, false);
        }
    }
}
