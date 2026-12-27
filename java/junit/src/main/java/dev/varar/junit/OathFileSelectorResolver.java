package dev.varar.junit;

import dev.varar.config.Config;
import dev.varar.core.Ast;
import dev.varar.core.Diagnostics;
import dev.varar.core.Drift;
import dev.varar.core.Parse;
import dev.varar.core.Plan;
import dev.varar.core.Reference;
import dev.varar.core.Select;
import dev.varar.runner.BaselineStores;
import dev.varar.runner.Discovery;
import dev.varar.runner.Group;
import dev.varar.runner.Run;
import dev.varar.runner.StepLoader;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;
import org.junit.platform.engine.DiscoverySelector;
import org.junit.platform.engine.TestDescriptor;
import org.junit.platform.engine.TestSource;
import org.junit.platform.engine.UniqueId;
import org.junit.platform.engine.discovery.ClasspathResourceSelector;
import org.junit.platform.engine.discovery.DirectorySelector;
import org.junit.platform.engine.discovery.DiscoverySelectors;
import org.junit.platform.engine.discovery.FileSelector;
import org.junit.platform.engine.discovery.UniqueIdSelector;
import org.junit.platform.engine.support.descriptor.ClasspathResourceSource;
import org.junit.platform.engine.support.descriptor.FilePosition;
import org.junit.platform.engine.support.descriptor.FileSource;
import org.junit.platform.engine.support.discovery.SelectorResolver;

/**
 * Resolves the file-shaped selectors that {@code ClasspathRootSelector}/{@code
 * PackageSelector}/{@code ModuleSelector} are reduced to (see {@link
 * DiscoverySelectorResolver}), plus {@code FileSelector}/{@code DirectorySelector} given
 * directly, into one {@link OathFileDescriptor} per {@code .md} resource/file matching {@code
 * config.docsInclude()}/{@code docsExclude()} — ported from {@code
 * cucumber-junit-platform-engine}'s {@code FeatureFileResolver} (classpath-resource case) and
 * {@code FileContainerSelectorResolver} (directory-expansion case), ONE {@code SelectorResolver}
 * covering both because var, unlike Cucumber, has no scenario-outline/rule nesting to warrant
 * splitting concerns across several resolver classes.
 *
 * <p>Filesystem-based selectors ({@link FileSelector}/{@link DirectorySelector}) are relativized
 * against the current working directory (the module's base directory under Maven/Gradle
 * Surefire) since no {@code var.root} configuration key exists yet — flagged as a follow-up if a
 * real caller ever needs a different root.
 *
 * <p><strong>Task 10:</strong> once a resolved selector's {@code oathPath}/{@code TestSource} is
 * known, this resolver also reads that file's actual text ({@link #readContent}), plans it against
 * the {@link StepLoader.LoadedSteps} threaded through the constructor (loaded once per discovery
 * pass by {@link OathTestEngine#discover}, not per file — see {@link OathEngineDescriptor}'s
 * javadoc), and adds one {@link ExampleDescriptor} leaf per {@link Plan.PlannedExample} as a
 * child of the {@link OathFileDescriptor} it creates.
 *
 * <p><strong>Task 17:</strong> {@link #fileDescriptors} caches the one {@link OathFileDescriptor}
 * built per {@code oathPath}, for the lifetime of this resolver instance — one discovery pass (see
 * {@link DiscoverySelectorResolver}'s constructor, which builds a fresh {@link
 * OathFileSelectorResolver} per {@code EngineDiscoveryRequestResolver}, itself built fresh per
 * {@link OathTestEngine#discover} call). Without it, resolving two bare {@code UniqueIdSelector}s
 * for two different examples in the same file — no accompanying file/classpath selector — silently
 * dropped the second example from the discovered tree entirely (see {@link #resolveOneExample}'s
 * javadoc for why, and why it wasn't "two containers" as first suspected).
 */
final class OathFileSelectorResolver implements SelectorResolver {

    private final Config config;
    private final StepLoader.LoadedSteps loadedSteps;

    /**
     * The directory varar.config.json was loaded from ({@code varar.config.root}, default the JVM
     * working directory) — docs globs and oath paths are relative to it, so pointing the
     * parameter at another directory relocates config and file matching together.
     */
    private final Path root;

    /**
     * One {@link OathFileDescriptor} per {@code oathPath}, reused across every {@code resolve(...)}
     * call in this discovery pass (Task 17) — see this class's javadoc.
     */
    private final Map<String, OathFileDescriptor> fileDescriptors = new HashMap<>();

    /**
     * The project's reference topology (ADR 0016), built lazily from the config globs — the full
     * set, never the filtered view a single-selector run would give. Whether a section is a
     * standalone example depends on whether another oath references it, which no single file can
     * answer.
     */
    private Reference.OathWorkspace workspace;

    private final Drift.BaselineStore baselineStore;
    private final boolean update;

    /** The group the run picked (ADR 0020) and its resolved selector; both {@code null} for none. */
    private final String group;

    private final Select.ResolvedSelector selector;

    OathFileSelectorResolver(
            Config config,
            Path root,
            StepLoader.LoadedSteps loadedSteps,
            String group,
            Select.ResolvedSelector selector) {
        this.config = config;
        this.root = root.toAbsolutePath().normalize();
        this.loadedSteps = loadedSteps;
        this.group = group;
        this.selector = selector;
        this.baselineStore = BaselineStores.file(this.root);
        this.update = "true".equals(System.getProperty("varar.update"))
                || "1".equals(System.getenv("VARAR_UPDATE"))
                || "true".equals(System.getenv("VARAR_UPDATE"));
    }

    /** Whether a classpath resource name (already relative, POSIX-separated) is an oath. */
    boolean matchesOath(String resourceName) {
        return Discovery.matchOath(Path.of(resourceName), config.docsInclude(), config.docsExclude(), Path.of(""));
    }

    @Override
    public Resolution resolve(ClasspathResourceSelector selector, Context context) {
        String name = selector.getClasspathResourceName();
        if (!matchesOath(name)) {
            return Resolution.unresolved();
        }
        return toResolution(context, name, ClasspathResourceSource.from(name));
    }

    @Override
    public Resolution resolve(DirectorySelector selector, Context context) {
        Path dir = selector.getPath();
        if (!Files.isDirectory(dir)) {
            return Resolution.unresolved();
        }
        Set<DiscoverySelector> selectors = new HashSet<>();
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().endsWith(".md"))
                    // selectFile(String), not selectFile(File): the File overload
                    // canonicalizes, dereferencing symlinks — a symlinked oath must
                    // match docsInclude by its apparent path, not its target's.
                    .forEach(p -> selectors.add(DiscoverySelectors.selectFile(p.toString())));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        if (selectors.isEmpty()) {
            return Resolution.unresolved();
        }
        return Resolution.selectors(selectors);
    }

    @Override
    public Resolution resolve(FileSelector selector, Context context) {
        Path path = selector.getPath();
        if (!Discovery.matchOath(path, config.docsInclude(), config.docsExclude(), root)) {
            return Resolution.unresolved();
        }
        String relPath =
                root.relativize(path.toAbsolutePath().normalize()).toString().replace('\\', '/');
        return toResolution(context, relPath, FileSource.from(path.toFile()));
    }

    /**
     * Round-trips a {@link UniqueIdSelector} for one of our own descriptors (file or example) back
     * into a fresh discovery, so {@code UniqueIdSelector}-only requests (an IDE's "re-run this
     * test" action) work standalone, without an accompanying file/classpath selector.
     *
     * <p>Framework mechanics (confirmed by reading {@code EngineDiscoveryRequestResolution}'s
     * source): a bare {@code UniqueIdSelector} is NOT specially expanded by the platform itself —
     * a {@code SelectorResolver} must explicitly resolve it, or it is left unresolved.
     *
     * <ul>
     *   <li>A file-level {@code UniqueId} (no {@code "example"} segment) round-trips through {@link
     *       #fileSelectorFor}/{@link Context#resolve(DiscoverySelector)} exactly like a direct
     *       file/classpath selector — every example, since selecting the whole file means "run all
     *       of it".
     *   <li>An example-level {@code UniqueId} plans the file (unavoidable — {@code varar-core}'s
     *       {@code Plan.plan} is whole-document, not per-example) but adds <strong>only</strong> the
     *       one matching {@link Plan.PlannedExample} as the container's child, via {@link
     *       #createDescriptor(TestDescriptor, String, TestSource, Integer)}'s {@code onlyLine}
     *       filter — so "discover only that one" holds: no sibling leaves appear in the tree, unlike
     *       naively resolving the whole file and picking one descriptor back out of it.
     * </ul>
     *
     * <p><strong>Task 17 — the multi-selector merge gap (was believed to produce two containers;
     * confirmed by direct experiment to actually be worse — silent loss):</strong> selecting two
     * <em>different</em> examples from the <em>same</em> file via two bare {@code UniqueIdSelector}s
     * in one request, with no accompanying file/classpath selector, used to build a brand-new {@link
     * OathFileDescriptor} object on every call. The real {@code
     * EngineDiscoveryRequestResolution.DefaultContext#createAndAdd} (decompiled/read from {@code
     * junit-platform-engine-6.1.2-sources.jar}) only substitutes a previously-added descriptor for a
     * colliding {@code UniqueId} when that id was already registered via a {@code Resolution}'s
     * {@code Match} — and the {@code Match} this method returns wraps the <em>example</em>
     * descriptor, never the file descriptor itself, so the file's own {@code UniqueId} is never in
     * that registry. The second call's freshly-built {@link OathFileDescriptor} (with the second
     * example as its only child) therefore fell through to a plain {@code
     * parent.addChild(secondDescriptor)} — and since {@link
     * org.junit.platform.engine.support.descriptor.AbstractTestDescriptor}'s children are stored in
     * a {@code Set} keyed by {@code UniqueId} equality, adding a second, different object with the
     * <em>same</em> {@code UniqueId} as the first is a silent no-op: the second object never actually
     * joins the real tree rooted at the engine descriptor, even though {@code addChild} unconditionally
     * points its {@code parent} field back at the engine descriptor (a dangling, unreachable object).
     * Net effect, confirmed empirically before this fix: exactly ONE container reaches the final tree,
     * with only the FIRST selector's example as its child — the second example silently vanishes, no
     * exception, no duplicate.
     *
     * <p>The fix: {@link #fileDescriptors} caches the one {@link OathFileDescriptor} built per {@code
     * oathPath} for this resolver's lifetime (one discovery pass). A later call for the same {@code
     * oathPath} reuses that exact object and adds the newly-requested example as an additional child
     * of it, via {@link #createDescriptor}/{@link #mergeChildren} — so {@code
     * context.addToParent}'s eventual {@code parent.addChild(...)} re-adds the very same object
     * already wired into the tree (a genuine no-op, not a silently-discarded duplicate), and the new
     * child is reachable because it was added to the object that IS in the tree, not a throwaway
     * clone of it.
     */
    @Override
    public Resolution resolve(UniqueIdSelector selector, Context context) {
        UniqueId uniqueId = selector.getUniqueId();
        Optional<String> oathPath = segmentValue(uniqueId, OathFileDescriptor.SEGMENT_TYPE);
        if (oathPath.isEmpty()) {
            return Resolution.unresolved();
        }
        Optional<String> exampleLine = segmentValue(uniqueId, ExampleDescriptor.SEGMENT_TYPE);
        if (exampleLine.isEmpty()) {
            return context.resolve(fileSelectorFor(oathPath.get()))
                    .map(Match::exact)
                    .map(Resolution::match)
                    .orElseGet(Resolution::unresolved);
        }
        return resolveOneExample(context, oathPath.get(), exampleLine.get());
    }

    private Resolution resolveOneExample(Context context, String oathPath, String lineValue) {
        int line;
        try {
            line = Integer.parseInt(lineValue);
        } catch (NumberFormatException e) {
            return Resolution.unresolved();
        }
        DiscoverySelector fileSelector = fileSelectorFor(oathPath);
        if (!matchesFileSelector(fileSelector)) {
            return Resolution.unresolved();
        }
        TestSource source = sourceForSelector(fileSelector);
        Optional<OathFileDescriptor> fileDescriptor =
                context.addToParent(parent -> Optional.of(createDescriptor(parent, oathPath, source, line)));
        // Task 17: look up the child that matches THIS call's line, rather than blindly taking
        // getChildren()'s first entry — once the cache (below) lets a second resolveOneExample call
        // for the same file return the SAME, now-two-child OathFileDescriptor, "first child" would
        // incorrectly re-resolve to the FIRST example again for every subsequent selector.
        return fileDescriptor
                .flatMap(fd -> childForLine(fd, line))
                .map(Match::exact)
                .map(Resolution::match)
                .orElseGet(Resolution::unresolved);
    }

    /** The child of {@code fileDescriptor} whose {@code UniqueId} last segment is {@code line}. */
    private static Optional<? extends TestDescriptor> childForLine(OathFileDescriptor fileDescriptor, int line) {
        String value = String.valueOf(line);
        return fileDescriptor.getChildren().stream()
                .filter(child ->
                        value.equals(child.getUniqueId().getLastSegment().getValue()))
                .findFirst();
    }

    private static Optional<String> segmentValue(UniqueId uniqueId, String segmentType) {
        for (UniqueId.Segment segment : uniqueId.getSegments()) {
            if (segmentType.equals(segment.getType())) {
                return Optional.of(segment.getValue());
            }
        }
        return Optional.empty();
    }

    /**
     * Reconstructs the same selector kind {@link #resolve(FileSelector, Context)}/{@link
     * #resolve(ClasspathResourceSelector, Context)} would have been given for {@code oathPath} —
     * a real file on disk (relative to {@link #root}) if one exists there, a classpath resource
     * otherwise (mirrors how a Maven/Gradle test-resource's classpath copy lives under {@code
     * target/test-classes}, NOT under {@code root}, so this check never misclassifies one as the
     * other).
     */
    private DiscoverySelector fileSelectorFor(String oathPath) {
        // normalize() lexically: a ..-laden oathPath (oath outside the config root)
        // resolved against root must not be handed to the filesystem raw — physical
        // ..-traversal through a symlinked ancestor diverges from the lexical path.
        Path candidate = root.resolve(oathPath).normalize();
        if (Files.isRegularFile(candidate)) {
            // selectFile(String), not selectFile(File) — see resolve(DirectorySelector).
            return DiscoverySelectors.selectFile(candidate.toString());
        }
        return DiscoverySelectors.selectClasspathResource(oathPath);
    }

    /** The same {@code config.docsInclude()}/{@code docsExclude()} guard {@link #resolve} methods apply. */
    private boolean matchesFileSelector(DiscoverySelector selector) {
        if (selector instanceof FileSelector fileSelector) {
            return Discovery.matchOath(fileSelector.getPath(), config.docsInclude(), config.docsExclude(), root);
        }
        if (selector instanceof ClasspathResourceSelector classpathSelector) {
            return matchesOath(classpathSelector.getClasspathResourceName());
        }
        return false;
    }

    private static TestSource sourceForSelector(DiscoverySelector selector) {
        if (selector instanceof FileSelector fileSelector) {
            return FileSource.from(fileSelector.getPath().toFile());
        }
        if (selector instanceof ClasspathResourceSelector classpathSelector) {
            return ClasspathResourceSource.from(classpathSelector.getClasspathResourceName());
        }
        throw new IllegalStateException("unsupported selector: " + selector);
    }

    private Resolution toResolution(Context context, String oathPath, TestSource source) {
        return context.addToParent(parent -> Optional.of(createDescriptor(parent, oathPath, source, null)))
                .map(Match::exact)
                .map(Resolution::match)
                .orElseGet(Resolution::unresolved);
    }

    /**
     * Returns the ONE {@link OathFileDescriptor} for {@code oathPath} within this discovery pass —
     * from {@link #fileDescriptors} if a previous call (for this or a different example/selector)
     * already built it, otherwise a freshly-planned one, cached for every subsequent call. Either
     * way, ensures a {@link ExampleDescriptor} child exists for every {@link Plan.PlannedExample}
     * matching {@code onlyLine} (or, if {@code onlyLine} is {@code null}, every example in the
     * file) — via {@link #mergeChildren} — WITHOUT discarding children a previous call already
     * added. This is the Task 17 fix: reusing the same object, rather than building a new one per
     * call, is what lets a second bare {@code UniqueIdSelector} for a different example in the same
     * file add a sibling instead of silently vanishing (see {@link #resolveOneExample}'s javadoc).
     */
    private Reference.OathWorkspace workspace() {
        if (workspace == null) {
            List<Ast.Doc> docs = new ArrayList<>();
            for (Path oath : Discovery.findOaths(config.docsInclude(), config.docsExclude(), root)) {
                try {
                    docs.add(Parse.parse(relOf(oath), Files.readString(oath)));
                } catch (IOException e) {
                    // A file that vanished between discovery and read contributes nothing.
                }
            }
            workspace = Reference.buildWorkspace(docs);
        }
        return workspace;
    }

    private String relOf(Path oath) {
        return root.toAbsolutePath()
                .normalize()
                .relativize(oath.toAbsolutePath().normalize())
                .toString()
                .replace('\\', '/');
    }

    private OathFileDescriptor createDescriptor(
            TestDescriptor parent, String oathPath, TestSource source, Integer onlyLine) {
        OathFileDescriptor existing = fileDescriptors.get(oathPath);
        if (existing != null) {
            mergeChildren(existing, source, onlyLine);
            return existing;
        }
        UniqueId uniqueId = parent.getUniqueId().append(OathFileDescriptor.SEGMENT_TYPE, oathPath);
        String content = readContent(source);
        Plan.ExecutionPlan plan =
                Run.planOath(oathPath, content, loadedSteps.registry(), workspace(), config.diagnostics());
        // Which of this oath's examples the group selects (ADR 0020); null when the run picked no
        // group. A selection file line of this oath that selects nothing fails the oath with one
        // varar:selection leaf, and none of its examples run: the selection must not shrink
        // quietly. Planning, drift and diagnostics below still cover every example.
        Set<String> selected = null;
        String selectionError = null;
        if (selector != null) {
            try {
                selected = Group.selectedKeys(selector, oathPath, plan.examples());
            } catch (Select.SelectionException e) {
                selected = Set.of();
                selectionError = e.getMessage();
            }
        }
        OathFileDescriptor fileDescriptor =
                new OathFileDescriptor(uniqueId, oathPath, source, content, loadedSteps, plan, root, group, selected);
        mergeChildren(fileDescriptor, source, onlyLine);
        if (selectionError != null) {
            fileDescriptor.addChild(new GroupErrorDescriptor(
                    uniqueId.append(GroupErrorDescriptor.SEGMENT_TYPE, "selection"),
                    "varar:selection",
                    source,
                    selectionError));
        }
        // Reconcile drift once per oath (only on a full-file discovery — never a single-example
        // re-run, where onlyLine is set): a clean run records/updates varar.lock; a paragraph
        // that was an example and no longer matches becomes a failing drift leaf.
        if (onlyLine == null) {
            addDriftChildren(fileDescriptor, source, plan);
            addDiagnosticChildren(fileDescriptor, source, plan);
        }
        fileDescriptors.put(oathPath, fileDescriptor);
        return fileDescriptor;
    }

    /**
     * Adds one {@link ExampleDescriptor} child to {@code fileDescriptor} per {@link
     * Plan.PlannedExample} matching {@code onlyLine} (every example, if {@code onlyLine} is {@code
     * null}) that isn't ALREADY one of its children — the "already a child" check is what makes this
     * safe to call repeatedly on the same, cached {@code fileDescriptor} across several {@code
     * resolve(...)} calls in one discovery pass, adding only the genuinely new sibling each time
     * rather than re-adding (or duplicating) ones a previous call already attached.
     */
    private void mergeChildren(OathFileDescriptor fileDescriptor, TestSource source, Integer onlyLine) {
        Set<String> existingLines = new HashSet<>();
        for (TestDescriptor child : fileDescriptor.getChildren()) {
            existingLines.add(child.getUniqueId().getLastSegment().getValue());
        }
        for (Plan.PlannedExample example : fileDescriptor.plan().examples()) {
            int line = example.span().startLine();
            if (onlyLine != null && line != onlyLine) {
                continue;
            }
            if (existingLines.contains(String.valueOf(line))) {
                continue;
            }
            fileDescriptor.addChild(createExampleDescriptor(fileDescriptor, source, example));
        }
    }

    /**
     * Reconciles {@code fileDescriptor}'s oath against {@code varar.lock} and adds one failing
     * {@link DriftDescriptor} per drift. The oath path used as the baseline key is {@link
     * OathFileDescriptor#oathPath()} — the same relative, POSIX-separated path every port keys by.
     */
    private void addDriftChildren(OathFileDescriptor fileDescriptor, TestSource fileSource, Plan.ExecutionPlan plan) {
        Drift.Reconciliation reconciliation =
                Drift.reconcile(baselineStore, fileDescriptor.oathPath(), plan.doc(), plan, update);
        // A paragraph that became an example since the rewritten baseline (#120): reported, never gated.
        for (Drift.NewExample example : reconciliation.newExamples()) {
            System.err.println(Drift.newExampleNotice(fileDescriptor.oathPath(), example));
        }
        List<Drift.Drifted> drifts = reconciliation.drifts();
        // Two drifts can land on one paragraph (a lock listing a text more often than the document
        // now has it, ADR 0017), so a repeat on a line gets an occurrence suffix to keep its
        // UniqueId unique.
        Map<Integer, Integer> perLine = new HashMap<>();
        for (Drift.Drifted drift : drifts) {
            int occurrence = perLine.merge(drift.line(), 1, Integer::sum);
            String segment = "drift-" + drift.line() + (occurrence == 1 ? "" : "-" + occurrence);
            UniqueId uniqueId = fileDescriptor.getUniqueId().append(DriftDescriptor.SEGMENT_TYPE, segment);
            fileDescriptor.addChild(new DriftDescriptor(
                    uniqueId, "drift: " + drift.name(), withLine(fileSource, drift.line()), Drift.message(drift)));
        }
    }

    /**
     * Adds one failing {@link DiagnosticDescriptor} per error-severity plan diagnostic (ADR 0016) —
     * once per oath, as a sibling of its examples. An oath whose only paragraph is ambiguous or a
     * broken reference plans to zero examples; this leaf is what turns the run red.
     */
    private static void addDiagnosticChildren(
            OathFileDescriptor fileDescriptor, TestSource fileSource, Plan.ExecutionPlan plan) {
        Map<String, Integer> perPosition = new HashMap<>();
        for (Diagnostics.Diagnostic diagnostic : plan.diagnostics()) {
            if (diagnostic.severity() != Diagnostics.Severity.ERROR) continue;
            String base = DiagnosticDescriptor.code(diagnostic) + "-"
                    + diagnostic.span().startLine() + "-" + diagnostic.span().startCol();
            int occurrence = perPosition.merge(base, 1, Integer::sum);
            String segment = occurrence == 1 ? base : base + "-" + occurrence;
            UniqueId uniqueId = fileDescriptor.getUniqueId().append(DiagnosticDescriptor.SEGMENT_TYPE, segment);
            fileDescriptor.addChild(new DiagnosticDescriptor(
                    uniqueId,
                    withLine(fileSource, diagnostic.span().startLine()),
                    fileDescriptor.oathPath(),
                    diagnostic));
        }
    }

    private ExampleDescriptor createExampleDescriptor(
            OathFileDescriptor fileDescriptor, TestSource fileSource, Plan.PlannedExample example) {
        int line = example.span().startLine();
        UniqueId uniqueId = fileDescriptor.getUniqueId().append(ExampleDescriptor.SEGMENT_TYPE, String.valueOf(line));
        return new ExampleDescriptor(uniqueId, example.name(), withLine(fileSource, line), example);
    }

    /** Returns a copy of {@code fileSource} pointing at {@code line} (1-based), for IDE navigation. */
    private static TestSource withLine(TestSource fileSource, int line) {
        FilePosition position = FilePosition.from(line);
        if (fileSource instanceof ClasspathResourceSource crs) {
            return ClasspathResourceSource.from(crs.getClasspathResourceName(), position);
        }
        if (fileSource instanceof FileSource fs) {
            return FileSource.from(fs.getFile(), position);
        }
        // Every TestSource this resolver ever constructs (toResolution's two call sites) is one
        // of the two cases above; a third kind would be a bug in this class, not a runtime input.
        throw new IllegalStateException("unsupported TestSource: " + fileSource);
    }

    /** Reads a resolved oath's actual text — the classpath-resource or real-file case. */
    private static String readContent(TestSource source) {
        if (source instanceof ClasspathResourceSource crs) {
            return readClasspathResource(crs.getClasspathResourceName());
        }
        if (source instanceof FileSource fs) {
            return readFile(fs.getFile().toPath());
        }
        throw new IllegalStateException("unsupported TestSource: " + source);
    }

    private static String readClasspathResource(String name) {
        ClassLoader loader = Thread.currentThread().getContextClassLoader();
        try (InputStream in = loader.getResourceAsStream(name)) {
            if (in == null) {
                throw new UncheckedIOException(new IOException("classpath resource not found: " + name));
            }
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String readFile(Path path) {
        try {
            return Files.readString(path);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
