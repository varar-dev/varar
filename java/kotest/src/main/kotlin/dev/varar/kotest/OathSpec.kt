package dev.varar.kotest

import dev.varar.config.Config
import dev.varar.core.Diagnostics
import dev.varar.core.Drift
import dev.varar.core.Failure
import dev.varar.core.Parse
import dev.varar.core.Reference
import dev.varar.core.Result
import dev.varar.runner.BaselineStores
import dev.varar.runner.Discovery
import dev.varar.runner.Render
import dev.varar.runner.Results
import dev.varar.runner.Run
import dev.varar.runner.StepLoader
import io.kotest.core.spec.style.FunSpec
import java.nio.file.Files
import java.nio.file.Path

/**
 * The Kotest adapter: subclass, point `root` at the directory holding varar.config.json (whose
 * docs.include / docs.exclude / steps drive oath discovery and step loading — identical contract to
 * varar-junit's ConfigBridge/varar.config.root), and every planned example becomes one Kotest test
 * inside a per-oath-file container. All discovery/loading/ planning/failure-rendering is delegated
 * to varar-runner — this class contains zero pipeline logic.
 *
 * Every error-severity plan diagnostic (an ambiguous step, an `error` fence with no step, a broken
 * reference block — ADR 0016) is one failing test named `varar:diagnostic:<code>` in its oath's
 * container: such a paragraph plans to no example, so without it the suite would stay green having
 * checked nothing. v1 defers (matching pytest-varar) per-example fixture lifecycle.
 *
 * @param root the directory holding varar.config.json; also what its docs.include/docs.exclude
 *   globs resolve against (defaults to the module working directory, a missing varar.config.json
 *   there yielding the empty config).
 */
abstract class OathSpec(root: Path = Path.of(".")) : FunSpec() {

    init {
        val config = Config.load(root)
        val loaded = StepLoader.loadSteps(config.steps(), javaClass.classLoader)
        val baselineStore = BaselineStores.file(root)
        val update =
            System.getProperty("varar.update") == "true" ||
                System.getenv("VARAR_UPDATE") == "1" ||
                System.getenv("VARAR_UPDATE") == "true"
        val oaths = Discovery.findOaths(config.docsInclude(), config.docsExclude(), root)
        fun relOf(oathPath: Path) =
            root
                .toAbsolutePath()
                .normalize()
                .relativize(oathPath.toAbsolutePath().normalize())
                .toString()
                .replace('\\', '/')

        // Drop baselines for oaths the config no longer discovers. Reconciliation is per-oath and
        // never sees a path that has gone, so the lock would otherwise accumulate dead entries
        // forever (issue #70). Once per spec, keyed off the config globs — which here IS the full
        // set, since findOaths ignores whatever test filter Kotest was given.
        Drift.pruneBaselines(baselineStore, oaths.map(::relOf), update)

        // Run results for the language server (ADR 0014). Kotest has no per-file completion
        // hook here, so the collector flushes when the spec's last oath has been declared and
        // run — see the finalizer below.
        val results = Results()

        // Whether a section is a standalone example depends on whether another oath references it,
        // which is whole-project knowledge (ADR 0016). Built from the config globs — the full set,
        // for the same reason baseline pruning is.
        val workspace =
            Reference.buildWorkspace(
                oaths.mapNotNull { path ->
                    runCatching { Parse.parse(relOf(path), Files.readString(path)) }.getOrNull()
                }
            )

        for (oathPath in oaths) {
            val rel = relOf(oathPath)
            val source = Files.readString(oathPath)
            val plan = Run.planOath(rel, source, loaded.registry(), workspace)
            // The source of every oath this plan's steps were spliced in from (ADR 0016); their
            // hashes go in the run record, so a consumer can tell a stale failure from a live one.
            val referenced =
                plan
                    .examples()
                    .flatMap { it.steps() }
                    .mapNotNull { it.docPath() }
                    .distinct()
                    .mapNotNull { path -> workspace.docs()[path]?.let { path to it.source() } }
                    .toMap()
            val runs = Run.examplesWithRuns(plan, loaded.contexts(), Run.RecordingReporter())
            // Reconcile drift: a clean run records/updates varar.lock; a paragraph that was
            // an example and no longer matches becomes a failing test (accept with -Dvarar.update).
            val reconciliation = Drift.reconcile(baselineStore, rel, plan.doc(), plan, update)
            // A paragraph that became an example since the rewritten baseline (#120): reported,
            // never gated.
            for (example in reconciliation.newExamples()) {
                System.err.println(Drift.newExampleNotice(rel, example))
            }
            val drifts = reconciliation.drifts()
            context(rel) {
                for (exampleRun in runs) {
                    val example = exampleRun.example()
                    // Lines in THIS oath: a step a reference block spliced in from another oath
                    // (ADR 0016) contributes none, since its line is not in this file.
                    val lines =
                        example
                            .steps()
                            .filter { it.docPath() == null }
                            .map { it.matchSpan().startLine() }
                            .distinct()
                    test(example.name()) {
                        val firstLine = lines.firstOrNull() ?: 0
                        try {
                            exampleRun.run().run()
                        } catch (failure: Throwable) {
                            // Recorded here, where the Throwable is still in hand:
                            // Failure.toFailure reads the anchor the executor attached to it.
                            // What failed while releasing the example's state (ADR 0021) is
                            // recorded beside it, and rides on the failure as suppressed
                            // exceptions, as try-with-resources reports a close() that throws.
                            val failures = Failure.toExampleFailures(failure, rel, firstLine)
                            results.record(
                                rel,
                                source,
                                Result.ExampleResult(
                                    example.name(),
                                    Result.Status.FAILED,
                                    lines,
                                    failures.failure(),
                                    failures.releaseFailures(),
                                ),
                                referenced,
                            )
                            // Reuse the runner's span-anchored rendering — never
                            // re-derive failure text in an adapter.
                            throw AssertionError(
                                Render.renderFailure(failure, source, rel, firstLine),
                                failure,
                            )
                        }
                        results.record(
                            rel,
                            source,
                            Result.ExampleResult(example.name(), Result.Status.PASSED, lines, null),
                            referenced,
                        )
                    }
                }
                for (drift in drifts) {
                    test("drift: ${drift.name()}") { throw AssertionError(Drift.message(drift)) }
                }
                // Authoring mistakes fail the run (ADR 0016): one failing test per diagnostic,
                // named and worded as in every port. It records no run result — the run record
                // holds examples only.
                for (diagnostic in plan.diagnostics()) {
                    if (diagnostic.severity() != Diagnostics.Severity.ERROR) continue
                    val code = diagnostic.code().name.lowercase().replace('_', '-')
                    val span = diagnostic.span()
                    test("varar:diagnostic:$code") {
                        throw AssertionError(
                            "$rel:${span.startLine()}:${span.startCol()}: ${diagnostic.message()}"
                        )
                    }
                }
            }
        }

        // Every example of every oath has run by the time the spec finalizes — the first moment
        // the results are complete. Passing oaths are written too: a stale file would keep a
        // diagnostic on screen that this run has just cleared.
        afterSpec { results.flushAll(root) }
    }
}
