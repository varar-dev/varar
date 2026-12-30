@file:JvmName("ShapesSteps")

// Kotlin sibling of shapes.steps.ts / ShapesSteps.java (bundle
// 38-comparator-wildcard).
package dev.varar.kotlin.conformance.bundle38

import dev.varar.kotlin.Image
import dev.varar.kotlin.ImageContent
import dev.varar.kotlin.ImageMismatch
import dev.varar.kotlin.sensor
import dev.varar.kotlin.steps

val steps = steps {
    sensor("It looks like this:") { _: Image -> "square" }

    // Registered first, and still not the one a PNG gets.
    comparator("image/*") { _, _ ->
        ImageMismatch("compared by image/*", ImageContent.ofText("image/gif", "square"))
    }

    comparator("image/png") { _, _ ->
        ImageMismatch("compared by image/png", ImageContent.ofText("image/png", "square"))
    }
}
