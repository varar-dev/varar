package dev.varar.runner;

import dev.varar.core.Diagnostics;
import dev.varar.core.Execute;
import dev.varar.core.Parse;
import dev.varar.core.Plan;
import dev.varar.core.Reference;
import dev.varar.core.Registry;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * Bridges {@code varar-core}'s pure {@code Plan}/{@code Execute} pipeline into a
 * runner-friendly shape: plan an oath in one call ({@link #planOath}), then pair each
 * {@link Plan.PlannedExample} with a {@link Runnable} that actually runs it ({@link
 * #examplesWithRuns}) — mirrors Python's {@code examples_with_runs}.
 *
 * <p>Deliberately thin: all matching/planning/execution logic stays in {@code varar-core}
 * ({@link Plan}, {@link Execute}); this class only parses+plans in one call and zips
 * {@link Execute#collectExamples}'s result with {@link Plan.ExecutionPlan#examples()}.
 */
public final class Run {

    private Run() {}

    /**
     * Plans one oath. {@code workspace} carries every other oath in the project plus the sections a
     * reference block consumes (ADR 0016); it is required because an adapter that omitted it would
     * run consumed sections as standalone examples, which is green and wrong. Every configurable
     * diagnostic has its default level.
     */
    public static Plan.ExecutionPlan planOath(
            String path, String source, Registry registry, Reference.OathWorkspace workspace) {
        return planOath(path, source, registry, workspace, Map.of());
    }

    /**
     * As {@link #planOath(String, String, Registry, Reference.OathWorkspace)}, with the level of
     * each configurable diagnostic: the {@code diagnostics} of the project's varar.config.json. An
     * adapter passes it, so that a diagnostic the project made an error fails the run.
     */
    public static Plan.ExecutionPlan planOath(
            String path,
            String source,
            Registry registry,
            Reference.OathWorkspace workspace,
            Map<String, Diagnostics.DiagnosticLevel> levels) {
        return Plan.plan(Parse.parse(path, source), registry, workspace, levels);
    }

    /** One planned example paired with the {@link Runnable} that actually runs it. */
    public record ExampleRun(Plan.PlannedExample example, Runnable run) {}

    /**
     * Reports every diagnostic in {@code plan} via {@code reporter} (through {@link
     * Execute#collectExamples}), then returns one {@link ExampleRun} per {@link
     * Plan.PlannedExample}, in document order — the same order {@code plan.examples()}
     * and {@link Execute#collectExamples}'s returned queue both already preserve, zipped
     * pairwise here.
     *
     * <p>No {@link Execute.ExecutionObserver} is passed to {@link Execute#collectExamples}
     * — confirmed by reading {@code Execute.runExample}'s {@code
     * if (ports.observer() != null)} guards, a {@code null} observer is the documented
     * "don't observe" case, not a missing no-op instance this caller would need to supply.
     */
    public static List<ExampleRun> examplesWithRuns(
            Plan.ExecutionPlan plan, Function<String, Object> createContext, Execute.Reporter reporter) {
        return examplesWithRuns(
                plan, new Execute.StateContexts((file, scope) -> createContext.apply(file), null), reporter);
    }

    /**
     * As {@link #examplesWithRuns(Plan.ExecutionPlan, Function, Execute.Reporter)}, with the
     * state's release as well (ADR 0021): {@code contexts} creates each example's state and
     * closes it when the example ends. What a close throws is reported beside the example's own
     * failure, as suppressed exceptions on what its {@link Runnable} throws.
     */
    public static List<ExampleRun> examplesWithRuns(
            Plan.ExecutionPlan plan, Execute.StateContexts contexts, Execute.Reporter reporter) {
        return examplesWithRuns(plan, contexts, reporter, null);
    }

    /**
     * As {@link #examplesWithRuns(Plan.ExecutionPlan, Execute.StateContexts, Execute.Reporter)},
     * in a project: {@code root} is the directory varar.config.json is in, and an image block's
     * file (ADR 0023) is resolved against it, so the project's comparator gets a path it can open.
     */
    public static List<ExampleRun> examplesWithRuns(
            Plan.ExecutionPlan plan, Execute.StateContexts contexts, Execute.Reporter reporter, Path root) {
        Execute.ExecutePorts ports = Execute.ExecutePorts.of(reporter, contexts, null);
        if (root != null) {
            ports = ports.withResolveImage(path -> root.resolve(path).toString());
        }
        List<Execute.QueuedExample> queued = Execute.collectExamples(plan, ports);
        List<Plan.PlannedExample> examples = plan.examples();
        List<ExampleRun> runs = new ArrayList<>(queued.size());
        for (int i = 0; i < queued.size(); i++) {
            runs.add(new ExampleRun(examples.get(i), queued.get(i).run()));
        }
        return List.copyOf(runs);
    }

    /**
     * A minimal {@link Execute.Reporter} that just collects every diagnostic it's given,
     * in the order received. Lives in {@code varar-runner}'s main sources (not test-only)
     * because {@code varar-junit} needs SOME {@link Execute.Reporter} implementation too —
     * this trivial one is reusable there rather than duplicated.
     */
    public static final class RecordingReporter implements Execute.Reporter {
        private final List<Diagnostics.Diagnostic> diagnostics = new ArrayList<>();

        @Override
        public void diagnostic(Diagnostics.Diagnostic diagnostic) {
            diagnostics.add(diagnostic);
        }

        /** Every diagnostic reported so far, in the order received. */
        public List<Diagnostics.Diagnostic> diagnostics() {
            return List.copyOf(diagnostics);
        }
    }
}
