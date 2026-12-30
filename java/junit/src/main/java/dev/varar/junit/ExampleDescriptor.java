package dev.varar.junit;

import dev.varar.core.Failure;
import dev.varar.core.Plan;
import dev.varar.core.Result;
import dev.varar.runner.Render;
import java.util.List;
import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.support.descriptor.AbstractTestDescriptor;
import org.junit.platform.engine.support.hierarchical.Node;

/**
 * One leaf per {@link Plan.PlannedExample}, a child of the {@link OathFileDescriptor} its example
 * was planned from.
 *
 * <p>{@code UniqueId} segment type {@link #SEGMENT_TYPE} ({@code "example"}), value = {@code
 * example.span().startLine()} as a decimal string — deliberately <strong>not</strong> {@link
 * Plan.PlannedExample#name()} (the display name, derived from the example's Markdown text, shown
 * via {@link #getDisplayName()}). This is a hard requirement, not a nice-to-have: a {@code
 * UniqueId} built from wording would change whenever an
 * author edits a sentence without moving the example, silently breaking {@code UniqueIdSelector}
 * re-run-single-test (an IDE's "re-run this test" action round-trips the {@code UniqueId} it
 * captured on a previous run — if that id no longer resolves to the same example, or resolves to
 * a different one, the re-run silently does the wrong thing).
 *
 * <p>{@link #getSource()} is a {@code FileSource}/{@code ClasspathResourceSource} with a {@code
 * FilePosition} at that same {@code startLine()} — {@link Plan.PlannedExample} spans are 1-based
 * (see {@code Span}'s javadoc) and {@code FilePosition} requires line numbers greater than zero
 * (confirmed by reading {@code FilePosition}'s source), so no conversion is needed.
 *
 * <p>Retains the {@link Plan.PlannedExample} itself so it can be run; the registry/{@code
 * createContext}/source text it was planned against are reachable via its parent {@link
 * OathFileDescriptor} rather than duplicated here.
 *
 * <h2>Execution (Task 11)</h2>
 *
 * <p>{@link #execute} looks up ITS OWN {@link dev.varar.runner.Run.ExampleRun} from the
 * parent {@link OathFileDescriptor}'s cache ({@link OathFileDescriptor#runFor}) rather than
 * re-planning or re-collecting anything — planning already happened once, at discovery. On
 * success it returns normally, so JUnit Platform reports {@code SUCCESSFUL} (its own default). On
 * the underlying {@code Runnable} throwing, the caught {@code Throwable} — already carrying an
 * injected {@link StackTraceElement} pointing at the failing step's {@code .md} location, per
 * {@code Execute.runExample}'s {@code augmentStack} — is rendered via {@link Render#renderFailure}
 * into markdown-anchored text, then wrapped in {@link RenderedFailure} (preserving the original as
 * {@link Throwable#getCause()}) and thrown; JUnit Platform's {@code
 * TestExecutionResult.failed(Throwable)} then reports {@code getMessage()} from THAT wrapper.
 */
final class ExampleDescriptor extends AbstractTestDescriptor implements Node<OathEngineExecutionContext> {

    static final String SEGMENT_TYPE = "example";

    private final Plan.PlannedExample example;

    ExampleDescriptor(UniqueId uniqueId, String displayName, TestSource source, Plan.PlannedExample example) {
        super(uniqueId, displayName, source);
        this.example = example;
    }

    @Override
    public Type getType() {
        return Type.TEST;
    }

    /** The example this leaf was planned from. */
    Plan.PlannedExample example() {
        return example;
    }

    /**
     * An example outside the group the run picked (ADR 0020) is skipped with the platform's own
     * skip — so the count of what didn't run is on screen — and recorded as {@code skipped}.
     */
    @Override
    public SkipResult shouldBeSkipped(OathEngineExecutionContext context) {
        OathFileDescriptor fileDescriptor = fileDescriptor();
        if (fileDescriptor.isSelected(example)) {
            return SkipResult.doNotSkip();
        }
        fileDescriptor.recordResult(new Result.ExampleResult(example.name(), Result.Status.SKIPPED, lines(), null));
        return SkipResult.skip("not in the group picked with VARAR_GROUP");
    }

    /**
     * Lines in THIS oath. A step a reference block spliced in from another oath (ADR 0016)
     * contributes none: its line belongs to that document, and a line-wash renderer would decorate
     * an unrelated sentence here.
     */
    private List<Integer> lines() {
        return example.steps().stream()
                .filter(step -> step.docPath() == null)
                .map(step -> step.matchSpan().startLine())
                .distinct()
                .toList();
    }

    @Override
    public OathEngineExecutionContext execute(
            OathEngineExecutionContext context, DynamicTestExecutor dynamicTestExecutor) throws Exception {
        OathFileDescriptor fileDescriptor = fileDescriptor();
        Runnable run = fileDescriptor.runFor(example);
        List<Integer> lines = lines();
        int firstLine = lines.isEmpty() ? 0 : lines.get(0);
        try {
            run.run();
        } catch (Throwable error) {
            // Recorded here, where the Throwable itself is in hand: Failure.toFailure reads the
            // anchor the executor attached to it, which is what lets an editor underline the
            // failing step rather than its whole line. What failed while releasing the example's
            // state (ADR 0021) is recorded beside it — and is on the error already, as suppressed
            // exceptions, the way try-with-resources reports a close() that throws.
            Failure.ExampleFailures failures = Failure.toExampleFailures(error, fileDescriptor.oathPath(), firstLine);
            fileDescriptor.produce(error);
            fileDescriptor.recordResult(new Result.ExampleResult(
                    example.name(), Result.Status.FAILED, lines, failures.failure(), failures.releaseFailures()));
            String rendered =
                    Render.renderFailure(error, fileDescriptor.content(), fileDescriptor.oathPath(), firstLine);
            throw new RenderedFailure(rendered, error);
        }
        fileDescriptor.recordResult(new Result.ExampleResult(example.name(), Result.Status.PASSED, lines, null));
        return context;
    }

    /**
     * This leaf's parent, always a {@link OathFileDescriptor} — every {@link
     * ExampleDescriptor} is created and immediately added as a child of exactly one, by {@link
     * OathFileSelectorResolver#createDescriptor}, so by execution time (long after discovery)
     * {@link #getParent()} is populated.
     */
    private OathFileDescriptor fileDescriptor() {
        return (OathFileDescriptor)
                getParent().orElseThrow(() -> new IllegalStateException("no parent for " + getUniqueId()));
    }

    /**
     * Wraps a caught step failure so JUnit Platform's {@code TestExecutionResult.failed(...)}
     * reports {@link Render}'s markdown-anchored text as {@link #getMessage()}, without losing
     * the original exception's identity or stack trace — preserved whole as {@link #getCause()}.
     */
    static final class RenderedFailure extends RuntimeException {
        RenderedFailure(String renderedMessage, Throwable cause) {
            super(renderedMessage, cause);
        }
    }
}
