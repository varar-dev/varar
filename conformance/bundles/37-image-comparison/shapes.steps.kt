@file:JvmName("ShapesSteps")

// Kotlin sibling of shapes.steps.ts / ShapesSteps.java (bundle
// 37-image-comparison).
//
// An image block is the last slot of the step before it (ADR 0023). The
// comparators here decode nothing and open nothing: a "drawing" is a word, and
// it is the right one when it is the image's alt text.
package dev.varar.kotlin.conformance.bundle37

import dev.varar.kotlin.Image
import dev.varar.kotlin.ImageContent
import dev.varar.kotlin.ImageMismatch
import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps
import dev.varar.kotlin.stimulus

data class Drawing(val shape: String = "")

private val corners = mapOf("circle" to 0, "triangle" to 3, "square" to 4)

val steps = steps(::Drawing) {
    stimulus("I draw a {emph}") { shape: String -> Drawing(shape) }

    // The image block is the handler's last argument.
    stimulus("I trace this:") { image: Image -> Drawing(image.alt) }

    // One slot, the image: the return IS the drawing.
    sensor("It looks like this:") { _: Image -> shape }
    sensor("As a bitmap it looks like this:") { _: Image -> shape }
    sensor("As a photo it looks like this:") { _: Image -> shape }

    // Two slots: the parameter, then the image.
    sensor("It has {int} corners and looks like this:") { _: Int, _: Image ->
        listOf(corners[shape], shape)
    }

    // A slot with nothing returned for it.
    sensor("I forget what it looks like:") { _: Image -> null }

    // No picture of the difference.
    comparator("image/svg+xml") { expected, drawn ->
        if (drawn == expected.alt) null
        else ImageMismatch(
            "a $drawn, not a ${expected.alt}",
            ImageContent.ofText("image/svg+xml", drawn.toString()),
        )
    }

    // With a picture of the difference.
    comparator("image/png") { expected, drawn ->
        if (drawn == expected.alt) null
        else ImageMismatch(
            "a $drawn, not a ${expected.alt}",
            ImageContent.ofText("image/png", drawn.toString()),
            ImageContent.ofText("image/png", "${expected.alt} / $drawn"),
        )
    }
}
