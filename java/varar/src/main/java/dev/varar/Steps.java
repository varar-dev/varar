package dev.varar;

import dev.varar.core.Comparators;
import dev.varar.core.Execute;
import dev.varar.core.Registry;
import dev.varar.core.StepKind;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.WeakHashMap;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * The one object an author uses to declare a step file's state factory ({@link
 * #state}), its custom parameter types ({@link #param}), and its {@code
 * stimulus}/{@code sensor} steps. The runner constructs one per run per {@link
 * StepDefinitions} class and hands it to {@link StepDefinitions#register}:
 *
 * <pre>{@code
 * public final class CounterSteps implements StepDefinitions<Ctx> {
 *     @Override
 *     public void register(Steps<Ctx> s) {
 *         s.state(Ctx::new);
 *         s.stimulus("I increment", (Ctx ctx) -> new Ctx(ctx.count() + 1));
 *         s.sensor("The count is {int}", (Ctx ctx, Integer n) -> ctx.count());
 *     }
 * }
 * }</pre>
 *
 * <p>There is no global mutable accumulator and no reliance on static-initializer side
 * effects. This diverges deliberately from the TS/Python module-scope builder ({@code
 * internal.ts}'s {@code let steps = []}): those accumulators are not purely run-scoped
 * either — they usually get away with it because Node/Python execute a test file as a
 * fresh process — which is why both ship a reset hatch "for use in tests between isolated
 * scenarios". Java's classloader lifetime is not a run's lifetime, and {@code varar-junit}
 * runs in-process, where {@code LauncherSession} reuse, {@code @RepeatedTest} and "rerun
 * failed tests" all drive more than one registration cycle through one classloader. A
 * fresh {@code Steps} per run avoids needing a reset hatch at all. Independently,
 * CLAUDE.md's "functional core, imperative shell" rule settles it: mutable accumulation
 * belongs in a shell-owned adapter, never a global inside the pure facade.
 *
 * <p>Handlers are declared as a <em>typed arity ladder</em> (Cucumber-JVM's approach):
 * one functional interface per capture count, so a lambda's parameters type-check against
 * the intended captures — {@code (Ctx ctx, Integer n) -> …} without any cast. Because the
 * overloads are disambiguated by lambda arity rather than parameter type, write the
 * parameter types explicitly: {@code (Ctx ctx, Integer n) -> …}, not {@code (ctx, n) -> …}.
 *
 * <p>A {@code Steps} only <em>collects</em> what a class declares — parameter types and
 * steps, as data. Nothing is compiled until every step class of the project has
 * registered: {@link #merge} then builds the project's one registry, defining every
 * parameter type before compiling any expression. That is what lets a {@code {name}}
 * declared in one step class be used in every other, whatever order they load in.
 *
 * <p>Source location is captured via {@link StackWalker}, walking past this class's own
 * frames and any {@link StepsGlue}-annotated facade (e.g. varar-kotlin's {@code StepsScope})
 * to find the author's actual call site.
 *
 * @param <C> this step file's context-state type
 */
public final class Steps<C extends State> {

    private final List<Registry.ParameterTypeDefinition> parameterTypes = new ArrayList<>();
    private final List<Registry.StepDeclaration> steps = new ArrayList<>();
    private final List<Comparators.Registration> comparators = new ArrayList<>();
    private Function<RunContext, ? extends State> stateFactory = run -> State.Empty.INSTANCE;

    /** stimulus handler with no captures: observe {@code state}, return new state. */
    @FunctionalInterface
    public interface Stimulus0<C extends State> {
        C apply(C state);
    }

    /** stimulus handler with one capture {@code a}: return new state. */
    @FunctionalInterface
    public interface Stimulus1<C extends State, A> {
        C apply(C state, A a);
    }

    /** stimulus handler with two captures {@code a}, {@code b}: return new state. */
    @FunctionalInterface
    public interface Stimulus2<C extends State, A, B> {
        C apply(C state, A a, B b);
    }

    /** stimulus handler with three captures: return new state. */
    @FunctionalInterface
    public interface Stimulus3<C extends State, A, B, D> {
        C apply(C state, A a, B b, D d);
    }

    /** stimulus handler with four captures: return new state. */
    @FunctionalInterface
    public interface Stimulus4<C extends State, A, B, D, E> {
        C apply(C state, A a, B b, D d, E e);
    }

    /** stimulus handler with five captures: return new state. */
    @FunctionalInterface
    public interface Stimulus5<C extends State, A, B, D, E, F> {
        C apply(C state, A a, B b, D d, E e, F f);
    }

    /** sensor with no captures: observe {@code state}, return a value the core compares. */
    @FunctionalInterface
    public interface Sensor0<C extends State, R> {
        R apply(C state);
    }

    /** sensor with one capture {@code a}: return a value the core compares. */
    @FunctionalInterface
    public interface Sensor1<C extends State, A, R> {
        R apply(C state, A a);
    }

    /** sensor with two captures {@code a}, {@code b}: return a value the core compares. */
    @FunctionalInterface
    public interface Sensor2<C extends State, A, B, R> {
        R apply(C state, A a, B b);
    }

    /** sensor with three captures: return a value the core compares. */
    @FunctionalInterface
    public interface Sensor3<C extends State, A, B, D, R> {
        R apply(C state, A a, B b, D d);
    }

    /** sensor with four captures: return a value the core compares. */
    @FunctionalInterface
    public interface Sensor4<C extends State, A, B, D, E, R> {
        R apply(C state, A a, B b, D d, E e);
    }

    /** sensor with five captures: return a value the core compares. */
    @FunctionalInterface
    public interface Sensor5<C extends State, A, B, D, E, F, R> {
        R apply(C state, A a, B b, D d, E e, F f);
    }

    /**
     * A parameter type's {@code parse}: maps the matched capture groups to the argument
     * value a handler receives. Varargs (each capture group a separate argument), so
     * cucumber-expressions passes {@code groups[0]}, {@code groups[1]}, … directly.
     */
    /**
     * Compares the image an oath points at with what a sensor returned for it (ADR 0023).
     * Answers empty when the two are the same image, an {@link ImageMismatch} when not. Throwing
     * fails the step.
     */
    @FunctionalInterface
    public interface ImageComparator {
        Optional<ImageMismatch> compare(Image expected, Object returned) throws Exception;
    }

    @FunctionalInterface
    public interface Parse<T> {
        T apply(String... captures);
    }

    /**
     * Declares this step file's initial-state factory — a fresh state per example. A step
     * file whose steps are pure need not call this; handlers are then bound to {@link
     * State.Empty}.
     *
     * <p>A state that acquires something implements {@link AutoCloseable}: Varar closes the
     * last state (the one the last stimulus returned) when the example ends, whatever happened
     * (ADR 0021). A factory that throws has no state to close, so it releases whatever it had
     * acquired itself before throwing.
     */
    public Steps<C> state(Supplier<C> factory) {
        this.stateFactory = run -> factory.get();
        return this;
    }

    /**
     * As {@link #state(Supplier)}, for a state that wants to know how the example went: the
     * factory receives the example's {@link RunContext}, which the state keeps and reads {@link
     * RunContext#failure()} from in {@code close()}.
     *
     * <pre>{@code
     * s.state(run -> new Browser(openPage(), run));
     * }</pre>
     */
    public Steps<C> state(Function<RunContext, C> factory) {
        this.stateFactory = factory;
        return this;
    }

    /**
     * Declare a custom cucumber-expression parameter type with an identity parse — the
     * argument a handler receives for {@code {name}} is the matched text.
     *
     * <p>Parameter types live in one registry for the whole project: a type declared here
     * is usable as {@code {name}} in every step class, and in this one before or after
     * this call — expressions are compiled only once every step class has registered.
     * Declaring the same name twice, in one class or two, is an error.
     */
    public Steps<C> param(String name, Pattern regexp) {
        return define(name, regexp, groups -> groups[0], null);
    }

    /**
     * Declare a custom parameter type whose {@code parse} maps the matched capture
     * group(s) to the argument value a handler receives.
     */
    public <T> Steps<C> param(String name, Pattern regexp, Parse<T> parse) {
        return define(name, regexp, groups -> parse.apply(groups), null);
    }

    /**
     * As {@link #param(String, Pattern, Parse)}, additionally declaring {@code format} —
     * the inverse of {@code parse}, rendering a value of this type back in the document's
     * notation. Display-only: it never affects matching or the comparison verdict.
     */
    public <T> Steps<C> param(String name, Pattern regexp, Parse<T> parse, Function<T, String> format) {
        @SuppressWarnings("unchecked")
        Function<Object, String> erased = (Function<Object, String>) format;
        return define(name, regexp, groups -> parse.apply(groups), erased);
    }

    public Steps<C> stimulus(String expression, Stimulus0<C> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <A> Steps<C> stimulus(String expression, Stimulus1<C, A> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <A, B> Steps<C> stimulus(String expression, Stimulus2<C, A, B> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <A, B, D> Steps<C> stimulus(String expression, Stimulus3<C, A, B, D> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <A, B, D, E> Steps<C> stimulus(String expression, Stimulus4<C, A, B, D, E> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <A, B, D, E, F> Steps<C> stimulus(String expression, Stimulus5<C, A, B, D, E, F> handler) {
        return add(expression, StepKind.STIMULUS, handler);
    }

    public <R> Steps<C> sensor(String expression, Sensor0<C, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    public <A, R> Steps<C> sensor(String expression, Sensor1<C, A, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    public <A, B, R> Steps<C> sensor(String expression, Sensor2<C, A, B, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    public <A, B, D, R> Steps<C> sensor(String expression, Sensor3<C, A, B, D, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    public <A, B, D, E, R> Steps<C> sensor(String expression, Sensor4<C, A, B, D, E, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    public <A, B, D, E, F, R> Steps<C> sensor(String expression, Sensor5<C, A, B, D, E, F, R> handler) {
        return add(expression, StepKind.SENSOR, handler);
    }

    // ─── runner plumbing: not part of the authoring surface ───────────────────

    /**
     * The registry of what this {@code Steps} has collected so far, alone — as if it were
     * the project's only step class. Package-private: tests in this package only.
     */
    /**
     * Registers {@code compare} as the project's comparator for {@code mediaType} — {@code
     * image/png}, or a whole type, {@code image/*} (ADR 0023).
     *
     * <p>Varar compares no images itself. When an image follows a sensor in an oath, the
     * comparator for the image's media type is called with the image the oath points at and
     * whatever the sensor returned for it, untouched; it does all the reading. A media type has
     * one comparator for the whole project, whichever step file registers it; the exact type wins
     * over the whole type.
     */
    public Steps<C> comparator(String mediaType, ImageComparator compare) {
        StackWalker.StackFrame caller = authorFrame();
        comparators.add(new Comparators.Registration(
                mediaType,
                (expected, returned) -> compare.compare(imageOf(expected), returned)
                        .map(Steps::toCore)
                        .orElse(null),
                caller.getFileName(),
                caller.getLineNumber()));
        return this;
    }

    /** The image as a step and a comparator get it: what the core planned, in this API's type. */
    static Image imageOf(Comparators.ImageReference image) {
        return new Image(
                image.target(), image.path(), image.mediaType(), image.alt(), Optional.ofNullable(image.title()));
    }

    private static Comparators.ImageMismatch toCore(ImageMismatch mismatch) {
        return new Comparators.ImageMismatch(
                mismatch.summary(),
                toCore(mismatch.actual()),
                mismatch.difference().map(Steps::toCore).orElse(null));
    }

    private static Comparators.ImageContent toCore(ImageContent content) {
        return new Comparators.ImageContent(content.mediaType(), content.bytes());
    }

    Registry registry() {
        return Registry.build(parameterTypes, steps, comparators);
    }

    /** The registered state factory. Package-private: tests in this package only. */
    Function<RunContext, ? extends State> stateFactory() {
        return stateFactory;
    }

    /**
     * Instantiates nothing, compiles nothing and mutates nothing global: registers {@code
     * definitions} into a fresh {@code Steps} and returns what it declared, as data. The
     * wildcard capture lives here so callers can hold a {@code StepDefinitions<?>} without
     * naming its state type.
     *
     * <p>Runner/adapter plumbing — authors never call this.
     */
    public static Bound bind(StepDefinitions<?> definitions) {
        return bindCaptured(definitions);
    }

    private static <C extends State> Bound bindCaptured(StepDefinitions<C> definitions) {
        Steps<C> steps = new Steps<>();
        definitions.register(steps);
        return new Bound(steps.parameterTypes, steps.steps, steps.stateFactory, steps.comparators);
    }

    /**
     * What one registered step-definition class declared, uncompiled: its parameter types,
     * its steps, and its state factory (a facade-only concern — the core registry knows
     * about step expressions and handlers, not per-file state factories). {@link #merge}
     * turns every class's {@code Bound} into the project's one registry.
     *
     * <p>Runner/adapter plumbing — authors never construct this.
     */
    public record Bound(
            List<Registry.ParameterTypeDefinition> parameterTypes,
            List<Registry.StepDeclaration> steps,
            Function<RunContext, ? extends State> stateFactory,
            List<Comparators.Registration> comparators) {

        public Bound {
            parameterTypes = List.copyOf(parameterTypes);
            steps = List.copyOf(steps);
            comparators = List.copyOf(comparators);
        }

        /** A step class that registers no comparator. */
        public Bound(
                List<Registry.ParameterTypeDefinition> parameterTypes,
                List<Registry.StepDeclaration> steps,
                Function<RunContext, ? extends State> stateFactory) {
            this(parameterTypes, steps, stateFactory, List.of());
        }

        /**
         * This class's registry <em>alone</em>, as if it were the project's only step class
         * — so an expression naming a parameter type another class declares fails here. A
         * project with several step classes goes through {@link #merge} instead.
         */
        public Registry registry() {
            return Registry.build(parameterTypes, steps, comparators);
        }
    }

    /**
     * Builds the project's one registry from every step class's {@link Bound}: all their
     * parameter types are defined first, then every step expression is compiled against
     * the whole set — so a type one class declares is usable in every other, whatever
     * order {@code bounds} is in. The order decides only the order of the registry's steps.
     *
     * <p>Runner/adapter plumbing — authors never call this.
     *
     * @throws IllegalArgumentException if two classes declare the same parameter-type name
     *     or the same step expression, if an expression names a parameter type no class
     *     declares, or if two {@code Bound}s' steps report the same source file (one {@code
     *     Steps} per step-definition file — the file is what keys a state factory)
     */
    public static Merged merge(List<Bound> bounds) {
        return merge(bounds, null);
    }

    /**
     * As {@link #merge(List)}, for a run that picked {@code group} with {@code VARAR_GROUP} (ADR
     * 0020): every state factory receives it on its {@link RunContext#group()}. {@code null} when
     * the run picked none.
     */
    public static Merged merge(List<Bound> bounds, String group) {
        List<Registry.ParameterTypeDefinition> parameterTypes = new ArrayList<>();
        List<Registry.StepDeclaration> steps = new ArrayList<>();
        List<Comparators.Registration> comparators = new ArrayList<>();
        for (Bound bound : bounds) {
            parameterTypes.addAll(bound.parameterTypes());
            steps.addAll(bound.steps());
            comparators.addAll(bound.comparators());
        }
        // Built before the state factories are keyed, so a class loaded twice reports its
        // duplicate steps rather than its (equally duplicated) source file.
        Registry registry = Registry.build(parameterTypes, steps, comparators);

        Map<String, Function<RunContext, ? extends State>> factoriesByFile = new HashMap<>();
        for (Bound bound : bounds) {
            // Every step a class registers reports the same source file, so the first
            // one names the key for that class's state factory. A class with no steps
            // has no key, and needs none: only a step's own file is ever looked up.
            if (!bound.steps().isEmpty()) {
                String file = bound.steps().get(0).sourceFile();
                if (factoriesByFile.putIfAbsent(file, bound.stateFactory()) != null) {
                    throw new IllegalArgumentException(
                            "more than one steps registration reports the step-definition file \""
                                    + file
                                    + "\" (one steps per step-definition file)");
                }
            }
        }
        Map<String, Function<RunContext, ? extends State>> factories = Map.copyOf(factoriesByFile);
        // The run context each (example, step file) factory was handed, so release can set its
        // failure before closing. Weak keys: an example's scope is dropped once it has run.
        Map<Execute.ExampleScope, Map<String, ExampleRunContext>> runs =
                Collections.synchronizedMap(new WeakHashMap<>());
        Execute.CreateContext create = (file, scope) -> {
            Function<RunContext, ? extends State> factory = factories.get(file);
            if (factory == null) {
                throw new IllegalStateException(
                        "no state factory registered for step-definition file \"" + file + "\"");
            }
            ExampleRunContext run = new ExampleRunContext(group);
            runs.computeIfAbsent(scope, k -> new HashMap<>()).put(file, run);
            return factory.apply(run);
        };
        Execute.ReleaseContext release = (file, state, failure, scope) -> {
            Map<String, ExampleRunContext> byFile = runs.get(scope);
            ExampleRunContext run = byFile == null ? null : byFile.remove(file);
            if (byFile != null && byFile.isEmpty()) runs.remove(scope);
            if (run != null) run.failure = failure;
            return close(state);
        };
        return new Merged(registry, new Execute.StateContexts(create, release, Steps::imageOf));
    }

    /**
     * Closes {@code state} if it is {@link AutoCloseable}, and returns what that threw: the
     * exception, then each one suppressed on it, at any depth — try-with-resources' way of
     * reporting that closing several things failed more than once, so every one is reported
     * (ADR 0021).
     */
    static List<Throwable> close(Object state) {
        if (!(state instanceof AutoCloseable closeable)) return List.of();
        try {
            closeable.close();
            return List.of();
        } catch (Throwable t) {
            List<Throwable> errors = new ArrayList<>();
            flatten(t, errors);
            return List.copyOf(errors);
        }
    }

    // A close() that itself used try-with-resources nests: its second error is suppressed on
    // its first, and that one may carry its own.
    private static void flatten(Throwable t, List<Throwable> into) {
        for (Throwable seen : into) if (seen == t) return;
        into.add(t);
        for (Throwable s : t.getSuppressed()) flatten(s, into);
    }

    /** The shell's side of one example's run context for one step file. */
    private static final class ExampleRunContext implements RunContext {
        private final Optional<String> group;
        private volatile Throwable failure;

        ExampleRunContext(String group) {
            this.group = Optional.ofNullable(group);
        }

        @Override
        public Optional<Throwable> failure() {
            return Optional.ofNullable(failure);
        }

        @Override
        public Optional<String> group() {
            return group;
        }
    }

    /**
     * A project's step classes, merged: the one registry, and the per-step-file state ports
     * {@code Execute} expects (keyed by a step's {@code expressionSourceFile}): create a fresh
     * state for an example, and close it when the example ends.
     *
     * <p>Runner/adapter plumbing — authors never construct this.
     */
    public record Merged(Registry registry, Execute.StateContexts contexts) {
        /** A fresh initial state for {@code file}, outside any example run — for tests. */
        public Function<String, Object> createContext() {
            return file -> contexts.createContext().create(file, new Execute.ExampleScope());
        }
    }

    private Steps<C> define(
            String name, Pattern regexp, Function<String[], Object> parse, Function<Object, String> format) {
        StackWalker.StackFrame caller = authorFrame();
        parameterTypes.add(new Registry.ParameterTypeDefinition(
                name, regexp, parse, format, caller.getFileName(), caller.getLineNumber()));
        return this;
    }

    private Steps<C> add(String expression, StepKind kind, Object handler) {
        StackWalker.StackFrame caller = authorFrame();
        steps.add(
                new Registry.StepDeclaration(expression, caller.getFileName(), caller.getLineNumber(), handler, kind));
        return this;
    }

    /** The author's call site: the first frame outside this class and any registration glue. */
    private static StackWalker.StackFrame authorFrame() {
        String thisClass = Steps.class.getName();
        String nestedPrefix = thisClass + "$";
        return StackWalker.getInstance(StackWalker.Option.RETAIN_CLASS_REFERENCE)
                .walk(frames -> frames.filter(f -> {
                            Class<?> declaring = f.getDeclaringClass();
                            String cn = declaring.getName();
                            // Exact match (this class) or a nested class of it — NOT mere
                            // string-prefix, which would wrongly also skip an unrelated
                            // class whose name happens to start the same (e.g. "StepsTest").
                            return !cn.equals(thisClass) && !cn.startsWith(nestedPrefix) && !isGlue(declaring);
                        })
                        .findFirst()
                        .orElseThrow());
    }

    /**
     * A frame belongs to registration glue if its declaring class — or any class
     * enclosing it (covers lambdas/anonymous classes synthesized inside a glue class) —
     * is annotated {@link StepsGlue}.
     */
    private static boolean isGlue(Class<?> declaring) {
        for (Class<?> c = declaring; c != null; c = c.getEnclosingClass()) {
            if (c.isAnnotationPresent(StepsGlue.class)) {
                return true;
            }
        }
        return false;
    }
}
