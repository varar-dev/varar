@file:JvmName("DefineState")
// File annotation: the capturing-arity overloads below are top-level extension
// functions, so their frames belong to THIS file's facade class — annotate it
// so Steps' StackWalker attributes registrations to the author's
// call site, exactly as the @StepsGlue on StepsScope does for the members.
@file:StepsGlue

package dev.varar.kotlin

import dev.varar.State
import dev.varar.StepDefinitions
import dev.varar.Steps
import dev.varar.StepsGlue
import java.util.function.Function
import java.util.function.Supplier
import kotlinx.coroutines.runBlocking

/**
 * Bridges an author's bare data-class state into the Java engine's `C extends State` bound: the
 * factory boxes, every wrapped handler unboxes to invoke the author lambda with the state as
 * receiver, and reboxes the result. Never visible outside this module.
 *
 * Closing the box closes the state it holds, when that state is [AutoCloseable] (ADR 0021): Varar
 * closes the last state of an example, the one the last stimulus returned, when the example ends.
 */
internal class StateBox<C : Any>(val value: C) : State, AutoCloseable {
    override fun close() {
        (value as? AutoCloseable)?.close()
    }
}

/**
 * What a state factory may receive: the run context of one example (ADR 0021).
 *
 * A state that acquires something implements [AutoCloseable], and Varar closes the last state when
 * the example ends, whatever happened. A state that wants to know how the example went keeps the
 * context its factory was given and reads [failure] in `close()`:
 * ```kotlin
 * data class Browser(val page: Page, val run: RunContext) : AutoCloseable {
 *     override fun close() {
 *         if (run.failure != null) page.screenshot("failure.png")
 *         page.close()
 *     }
 * }
 *
 * val browserSteps = steps({ run: RunContext -> Browser(openPage(), run) }) { … }
 * ```
 */
/** The image block after a step (ADR 0023), as the step and the project's comparator get it. */
typealias Image = dev.varar.Image

/** An image a comparator hands back: its media type and its bytes. */
typealias ImageContent = dev.varar.ImageContent

/**
 * A comparator's answer when two images differ: a summary in words, the image the sensor returned
 * and, optionally, a picture of the difference.
 */
typealias ImageMismatch = dev.varar.ImageMismatch

interface RunContext {
    /**
     * What failed the example — the thrown error, or the mismatch error for a sensor. `null` while
     * the example runs and when it passed; set before any state is closed. Read-only: looking
     * cannot change the verdict.
     */
    val failure: Throwable?

    /**
     * The group picked for this run with `VARAR_GROUP` (ADR 0020), or `null` when none was: every
     * example runs. One switch can then drive both which examples run and which driver the state is
     * assembled from: `steps({ run: RunContext -> Library(openDriver(run.group ?: "direct")) })`.
     */
    val group: String?
}

/** A state factory that receives the example's [RunContext]; see [steps]. */
fun interface StateFactory<C : Any> {
    fun create(run: RunContext): C
}

/**
 * The varar-kotlin author entry point. Returns an INERT, replayable [StepDefinitions]: nothing
 * registers when a top-level `val stepDefs = steps(::Ctx) { … }` initializes — the block is stored
 * and replayed against whatever fresh [Steps] the runner injects via [StepDefinitions.register].
 * This keeps the Java port's rule that mutable accumulation lives in the shell, never in a
 * facade-global (see Steps' javadoc), while giving Kotlin authors a file-scoped API.
 */
fun <C : Any> steps(
    factory: () -> C,
    block: StepsScope<C>.() -> Unit,
): StepDefinitions<*> =
    StepDefinitions<StateBox<C>> { steps ->
        steps.state(Supplier { StateBox(factory()) })
        StepsScope(steps).block()
    }

/**
 * As [steps], for a state that wants to know how the example went: the factory receives the
 * example's [RunContext], which the state keeps and reads [RunContext.failure] from in `close()`.
 * Declare the parameter's type so the lambda picks this overload:
 * ```kotlin
 * val houseSteps = steps({ run: RunContext -> House(openDoor(), run) }) { … }
 * ```
 */
fun <C : Any> steps(
    factory: StateFactory<C>,
    block: StepsScope<C>.() -> Unit,
): StepDefinitions<*> =
    StepDefinitions<StateBox<C>> { steps ->
        steps.state(
            Function<dev.varar.RunContext, StateBox<C>> { run ->
                StateBox(
                    factory.create(
                        object : RunContext {
                            override val failure: Throwable?
                                get() = run.failure().orElse(null)

                            override val group: String? = run.group().orElse(null)
                        }
                    )
                )
            }
        )
        StepsScope(steps).block()
    }

/**
 * Factory-less variant for a step file whose steps are pure — nothing to arrange, nothing to
 * evolve. Handlers run against [Unit]: a stimulus body simply performs its effect (its implicit
 * `Unit` return IS the unchanged state), a sensor returns the value the core compares.
 */
fun steps(block: StepsScope<Unit>.() -> Unit): StepDefinitions<*> = steps({}, block)

/**
 * The receiver of a [steps] block: bare `stimulus`/`sensor` calls, one overload per handler arity.
 * Handlers are `suspend` with the state as receiver; they run on the Java engine's synchronous
 * executor via [runBlocking].
 *
 * ONLY the zero-parameter overloads are members; the capturing arities are the top-level extension
 * functions below. This split is load-bearing, not style: a parameterless lambda (`sensor("…") {
 * cukes }`) type-checks against both a 0-parameter and a 1-parameter function type (the parameter
 * would be `it`), so same-scope overloads are irreparably ambiguous — K2 rejects the call. Members
 * win over extensions in overload resolution, so the parameterless lambda binds the member; a
 * lambda that declares parameters (`{ n: Int -> … }`) is inapplicable to the member and falls
 * through to the matching extension. Authors outside this package import the extensions alongside
 * [steps] (IDE auto-import handles it).
 *
 * A handler may declare FEWER parameters than the step supplies (captures plus the trailing
 * data-table/doc-string argument); the surplus is dropped — the same semantics as the TS facade,
 * where `sensor('… {int} …', () => cukes)` simply ignores the capture. Declaring MORE parameters
 * than the step supplies is an authoring error, reported at execution time by [HandlerAdapter].
 *
 * Annotated [StepsGlue] so registration-time StackWalker frames of this class are skipped and each
 * step's source location is the author's own `.steps.kt` call site.
 */
@StepsGlue
class StepsScope<C : Any> internal constructor(internal val binder: Steps<StateBox<C>>) {

    fun stimulus(expression: String, handler: suspend C.() -> C) {
        binder.stimulus(expression, StimulusAdapter<C>(0) { c, _ -> handler(c) })
    }

    fun <R> sensor(expression: String, handler: suspend C.() -> R) {
        binder.sensor(expression, SensorAdapter<C>(0) { c, _ -> handler(c) })
    }

    /**
     * Declares a custom cucumber-expression parameter type. Parameter types live in one registry
     * for the whole project: a type declared here is usable as `{name}` in every step file, and in
     * this one before or after this call — expressions are compiled only once every step file has
     * registered. Declaring the same name twice, in one file or two, is an error.
     *
     * [parse] turns the matched text into the value handlers receive; the optional [format] is its
     * inverse — value back to the document's notation — used only to render the actual side of a
     * parameter mismatch, never for matching or the comparison verdict. [format] is a named
     * parameter before the trailing [parse] lambda:
     * ```kotlin
     * param("money", Regex("""£\d+\.\d{2}"""), format = { "£%.2f".format(it.value) }) {
     *     groups -> Money.gbp(groups[0].substring(1).toBigDecimal())
     * }
     * ```
     */
    /**
     * Registers [compare] as the project's comparator for [mediaType] — `image/png`, or a whole
     * type, with a star for the subtype (ADR 0023).
     *
     * Varar compares no images itself. When an image follows a sensor in an oath, the comparator
     * for the image's media type is called with the image the oath points at and whatever the
     * sensor returned for it, untouched; it does all the reading, and answers `null` when the two
     * are the same image. A media type has one comparator for the whole project; the exact type
     * wins over the whole type.
     */
    fun comparator(
        mediaType: String,
        compare: (expected: Image, returned: Any?) -> ImageMismatch?,
    ) {
        binder.comparator(mediaType) { expected, returned ->
            java.util.Optional.ofNullable(compare(expected, returned))
        }
    }

    fun <T> param(
        name: String,
        regexp: Regex,
        format: ((T) -> String)? = null,
        parse: (Array<String>) -> T,
    ) {
        if (format == null) {
            binder.param(
                name,
                regexp.toPattern(),
                Steps.Parse<T> { captures -> parse(captures) },
            )
        } else {
            binder.param(
                name,
                regexp.toPattern(),
                Steps.Parse<T> { captures -> parse(captures) },
                Function<T, String> { value -> format(value) },
            )
        }
    }
}

fun <C : Any, A> StepsScope<C>.stimulus(expression: String, handler: suspend C.(A) -> C) {
    binder.stimulus(
        expression,
        StimulusAdapter<C>(1) { c, args -> @Suppress("UNCHECKED_CAST") handler(c, args[0] as A) },
    )
}

fun <C : Any, A, B> StepsScope<C>.stimulus(expression: String, handler: suspend C.(A, B) -> C) {
    binder.stimulus(
        expression,
        StimulusAdapter<C>(2) { c, args ->
            @Suppress("UNCHECKED_CAST") handler(c, args[0] as A, args[1] as B)
        },
    )
}

fun <C : Any, A, R> StepsScope<C>.sensor(expression: String, handler: suspend C.(A) -> R) {
    binder.sensor(
        expression,
        SensorAdapter<C>(1) { c, args -> @Suppress("UNCHECKED_CAST") handler(c, args[0] as A) },
    )
}

fun <C : Any, A, B, R> StepsScope<C>.sensor(expression: String, handler: suspend C.(A, B) -> R) {
    binder.sensor(
        expression,
        SensorAdapter<C>(2) { c, args ->
            @Suppress("UNCHECKED_CAST") handler(c, args[0] as A, args[1] as B)
        },
    )
}

fun <C : Any, A, B, D> StepsScope<C>.stimulus(
    expression: String,
    handler: suspend C.(A, B, D) -> C,
) {
    binder.stimulus(
        expression,
        StimulusAdapter<C>(3) { c, args ->
            @Suppress("UNCHECKED_CAST") handler(c, args[0] as A, args[1] as B, args[2] as D)
        },
    )
}

fun <C : Any, A, B, D, E> StepsScope<C>.stimulus(
    expression: String,
    handler: suspend C.(A, B, D, E) -> C,
) {
    binder.stimulus(
        expression,
        StimulusAdapter<C>(4) { c, args ->
            @Suppress("UNCHECKED_CAST")
            handler(c, args[0] as A, args[1] as B, args[2] as D, args[3] as E)
        },
    )
}

fun <C : Any, A, B, D, E, F> StepsScope<C>.stimulus(
    expression: String,
    handler: suspend C.(A, B, D, E, F) -> C,
) {
    binder.stimulus(
        expression,
        StimulusAdapter<C>(5) { c, args ->
            @Suppress("UNCHECKED_CAST")
            handler(c, args[0] as A, args[1] as B, args[2] as D, args[3] as E, args[4] as F)
        },
    )
}

fun <C : Any, A, B, D, R> StepsScope<C>.sensor(
    expression: String,
    handler: suspend C.(A, B, D) -> R,
) {
    binder.sensor(
        expression,
        SensorAdapter<C>(3) { c, args ->
            @Suppress("UNCHECKED_CAST") handler(c, args[0] as A, args[1] as B, args[2] as D)
        },
    )
}

fun <C : Any, A, B, D, E, R> StepsScope<C>.sensor(
    expression: String,
    handler: suspend C.(A, B, D, E) -> R,
) {
    binder.sensor(
        expression,
        SensorAdapter<C>(4) { c, args ->
            @Suppress("UNCHECKED_CAST")
            handler(c, args[0] as A, args[1] as B, args[2] as D, args[3] as E)
        },
    )
}

fun <C : Any, A, B, D, E, F, R> StepsScope<C>.sensor(
    expression: String,
    handler: suspend C.(A, B, D, E, F) -> R,
) {
    binder.sensor(
        expression,
        SensorAdapter<C>(5) { c, args ->
            @Suppress("UNCHECKED_CAST")
            handler(c, args[0] as A, args[1] as B, args[2] as D, args[3] as E, args[4] as F)
        },
    )
}

/**
 * Arity-tolerant execution shim shared by both adapters. The Java executor ({@code
 * Execute.invokeHandler}) reflects over the registered handler object for a public method whose
 * parameter count equals state + captures + the optional trailing table/doc-string arg — it never
 * dispatches through the SAM interface. Exposing one `apply` overload per supported call shape
 * (state + 0..6 args) lets a handler that declares fewer parameters than the step supplies simply
 * drop the surplus, which is what makes the approved `sensor("… {int} …") { cukes }` run, not just
 * compile. [arity] is what the author's lambda declared; supplying fewer arguments than that is an
 * authoring error surfaced with a step-authoring message rather than an index-out-of-bounds.
 */
internal abstract class HandlerAdapter(private val arity: Int) {

    protected fun arguments(supplied: List<Any?>): List<Any?> {
        require(supplied.size >= arity) {
            "handler declares $arity parameter(s) but the step supplies only ${supplied.size} " +
                "(captured expression arguments plus any trailing data table/doc string)"
        }
        return supplied
    }
}

internal class StimulusAdapter<C : Any>(
    arity: Int,
    private val f: suspend (C, List<Any?>) -> C,
) : HandlerAdapter(arity), Steps.Stimulus0<StateBox<C>> {

    override fun apply(box: StateBox<C>): StateBox<C> = call(box, listOf())

    fun apply(box: StateBox<C>, a: Any?): StateBox<C> = call(box, listOf(a))

    fun apply(box: StateBox<C>, a: Any?, b: Any?): StateBox<C> = call(box, listOf(a, b))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?): StateBox<C> = call(box, listOf(a, b, c))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?): StateBox<C> =
        call(box, listOf(a, b, c, d))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?, e: Any?): StateBox<C> =
        call(box, listOf(a, b, c, d, e))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?, e: Any?, f: Any?): StateBox<C> =
        call(box, listOf(a, b, c, d, e, f))

    private fun call(box: StateBox<C>, supplied: List<Any?>): StateBox<C> {
        val args = arguments(supplied)
        return StateBox(runBlocking { f(box.value, args) })
    }
}

internal class SensorAdapter<C : Any>(
    arity: Int,
    private val f: suspend (C, List<Any?>) -> Any?,
) : HandlerAdapter(arity), Steps.Sensor0<StateBox<C>, Any?> {

    override fun apply(box: StateBox<C>): Any? = call(box, listOf())

    fun apply(box: StateBox<C>, a: Any?): Any? = call(box, listOf(a))

    fun apply(box: StateBox<C>, a: Any?, b: Any?): Any? = call(box, listOf(a, b))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?): Any? = call(box, listOf(a, b, c))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?): Any? =
        call(box, listOf(a, b, c, d))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?, e: Any?): Any? =
        call(box, listOf(a, b, c, d, e))

    fun apply(box: StateBox<C>, a: Any?, b: Any?, c: Any?, d: Any?, e: Any?, f: Any?): Any? =
        call(box, listOf(a, b, c, d, e, f))

    private fun call(box: StateBox<C>, supplied: List<Any?>): Any? {
        val args = arguments(supplied)
        return runBlocking { f(box.value, args) }
    }
}
