package dev.varar.junit;

import dev.varar.core.Plan;
import dev.varar.core.Result;
import dev.varar.runner.Results;
import dev.varar.runner.Run;
import dev.varar.runner.StepLoader;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.support.descriptor.AbstractTestDescriptor;
import org.junit.platform.engine.support.hierarchical.Node;

/**
 * One container per discovered {@code .md} oath resource/file.
 *
 * <p>{@code UniqueId} segment type {@link #SEGMENT_TYPE} ({@code "oath"}), value = the
 * resource's relative path, POSIX-separated (mirrors {@code
 * cucumber-junit-platform-engine}'s {@code "feature"} segment). The display name is the same
 * relative path.
 *
 * <p>Carries this file's resolved source text, the session-scoped {@link StepLoader.LoadedSteps}
 * it was planned against, and the resulting {@link Plan.ExecutionPlan} — all read/computed once,
 * by {@link OathFileSelectorResolver}, at discovery time. One {@link ExampleDescriptor} child is
 * added per {@link Plan.PlannedExample} in {@link Plan.ExecutionPlan#examples()}; execution reaches
 * this data either straight from an example leaf's parent, or via {@link #plan()}/{@link
 * #loadedSteps()}/{@link #content()} directly. Beside them sit one failing {@link
 * DiagnosticDescriptor} per error-severity plan diagnostic (ADR 0016) and one {@link
 * DriftDescriptor} per drift — so an oath that plans to zero examples because of an authoring
 * mistake still has a child, and still fails the run.
 *
 * <h2>Execution (Task 11)</h2>
 *
 * <p>{@link Run#examplesWithRuns} is called exactly ONCE per file, in {@link #before}, and its
 * result cached in {@link #exampleRuns} — mirroring how {@link StepLoader#loadSteps} is cached
 * once-per-discovery-pass (Task 10), rather than re-planning/re-collecting per leaf. {@link
 * Node}'s contract guarantees {@link #before} completes, for this whole container, strictly
 * before any child's {@code execute()} runs (even under parallel execution, which this engine
 * doesn't enable yet, but a sibling's own state is never touched by this caching — see {@link
 * #runFor}'s javadoc) — so the one-time computation here is race-free without extra
 * synchronization. Each {@link ExampleDescriptor} leaf looks its own {@link Run.ExampleRun} up
 * from this cached list via {@link #runFor}, keyed by {@link Plan.PlannedExample} equality (a
 * {@code record}, so value-based) rather than re-deriving anything at execution time.
 */
final class OathFileDescriptor extends AbstractTestDescriptor implements Node<OathEngineExecutionContext> {

    static final String SEGMENT_TYPE = "oath";

    private final String oathPath;
    private final String content;
    private final StepLoader.LoadedSteps loadedSteps;
    private final Plan.ExecutionPlan plan;
    /** Where this oath's run results are written when its examples are done (ADR 0014). */
    private final Path root;

    /** Writes under {@code .varar/<group>/} when the run picked a group (ADR 0020). */
    private final Results results;

    /** The keys of the examples the run's group selects (ADR 0020); {@code null}: every one. */
    private final Set<String> selected;

    /** Populated once by {@link #before}, before any child's {@code execute()} runs. */
    private List<Run.ExampleRun> exampleRuns;

    OathFileDescriptor(
            UniqueId uniqueId,
            String oathPath,
            TestSource source,
            String content,
            StepLoader.LoadedSteps loadedSteps,
            Plan.ExecutionPlan plan,
            Path root,
            String group,
            Set<String> selected) {
        super(uniqueId, oathPath, source);
        this.oathPath = oathPath;
        this.content = content;
        this.loadedSteps = loadedSteps;
        this.plan = plan;
        this.root = root;
        this.results = new Results(group);
        this.selected = selected == null ? null : Set.copyOf(selected);
    }

    /** Whether {@code example} runs: the run picked no group, or the group selects it. */
    boolean isSelected(Plan.PlannedExample example) {
        return selected == null || selected.contains(example.key());
    }

    /**
     * The source of every oath this plan's steps were spliced in from (ADR 0016), read once. Their
     * hashes go in the run record, so a consumer can tell a stale failure from a live one. Populated
     * by {@link #before} alongside {@link #exampleRuns}, under the same ordering guarantee — reading
     * them per recorded example would be O(examples × references) disk reads.
     */
    private Map<String, String> referencedSources;

    /** Keeps the files a failure produced (ADR 0023), for {@link #after} to write. */
    void produce(Throwable error) {
        results.produce(error);
    }

    /** Records one example's outcome, for {@link #after} to persist. */
    void recordResult(Result.ExampleResult result) {
        if (referencedSources == null) referencedSources = readReferencedSources();
        results.record(oathPath, content, result, referencedSources);
    }

    private Map<String, String> readReferencedSources() {
        Map<String, String> out = new TreeMap<>();
        for (Plan.PlannedExample example : plan.examples()) {
            for (Plan.PlannedStep step : example.steps()) {
                if (step.docPath() == null) continue;
                try {
                    out.put(step.docPath(), Files.readString(root.resolve(step.docPath())));
                } catch (IOException e) {
                    // A file that vanished since the run contributes nothing.
                }
            }
        }
        return out;
    }

    @Override
    public Type getType() {
        return Type.CONTAINER;
    }

    /** This file's raw source text, as read at discovery time. */
    String content() {
        return content;
    }

    /**
     * This file's path, exactly as passed to {@link Run#planOath} at discovery time — the same
     * string an injected failure stack frame's {@code fileName} carries, so it must be passed
     * unchanged to {@code Render.renderFailure} for {@code Failure.toFailure}'s failing-line
     * lookup to find it.
     */
    String oathPath() {
        return oathPath;
    }

    /** The session-scoped, once-per-discovery-pass merged steps this file was planned against. */
    StepLoader.LoadedSteps loadedSteps() {
        return loadedSteps;
    }

    /** The {@code varar-core} plan this file's children ({@link ExampleDescriptor}) were built from. */
    Plan.ExecutionPlan plan() {
        return plan;
    }

    @Override
    public OathEngineExecutionContext before(OathEngineExecutionContext context) {
        // Run.examplesWithRuns only zips plan.examples() with the lazy Runnables
        // Execute.collectExamples produces — no example actually runs here; each Runnable
        // creates its own fresh per-(example, file) state when IT is invoked (see
        // Execute.runExample), so caching this list introduces no shared mutable state
        // between examples, in or out of document order.
        // Plan diagnostics are not reported from here: each error-severity one is already a
        // failing DiagnosticDescriptor child, added at discovery (ADR 0016).
        exampleRuns = Run.examplesWithRuns(plan, loadedSteps.contexts(), new Run.RecordingReporter(), root);
        referencedSources = readReferencedSources();
        return context;
    }

    /**
     * Every example in this oath has run, which is the first moment its results are complete —
     * write them for the language server (ADR 0014). A passing oath is written too: a stale file
     * would keep a diagnostic on screen that this run has just cleared.
     */
    @Override
    public void after(OathEngineExecutionContext context) {
        results.flush(root, oathPath);
    }

    /**
     * The {@link Run.ExampleRun} planned for {@code example}, looked up from the list {@link
     * #before} cached once for this whole file — never recomputed per leaf. {@code example} is
     * matched by {@code equals()} against {@link Run.ExampleRun#example()}: {@link
     * Plan.PlannedExample} is a plain {@code record}, so this is a value comparison, robust
     * whether or not the two sides happen to be the same object reference.
     *
     * @throws IllegalStateException if called before {@link #before}, or with an {@code example}
     *     this file's plan never produced (both would be this engine's own bug, not a runtime
     *     input to defend against).
     */
    Runnable runFor(Plan.PlannedExample example) {
        if (exampleRuns == null) {
            throw new IllegalStateException("runFor() called before before(): " + oathPath);
        }
        for (Run.ExampleRun run : exampleRuns) {
            if (run.example().equals(example)) {
                return run.run();
            }
        }
        throw new IllegalStateException("no ExampleRun found for " + example + " in " + oathPath);
    }
}
