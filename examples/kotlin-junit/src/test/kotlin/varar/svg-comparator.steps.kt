@file:JvmName("SvgComparatorSteps")

package varar

import dev.varar.kotlin.ImageContent
import dev.varar.kotlin.ImageMismatch
import dev.varar.kotlin.steps
import java.io.File

// Varar compares no images itself. This is the project's comparator for SVG: it reads the image
// the oath points at and compares it, as text, with the SVG a sensor returned. When they differ
// it hands back what the sensor drew; Varar writes that under .varar/artifacts/ and names it in
// the run result.
val svgComparatorSteps = steps {
    comparator("image/svg+xml") { expected, returned ->
        require(returned is String) { "a sensor followed by an SVG must return the SVG as text" }
        val actual = ImageContent.ofText("image/svg+xml", returned)
        val baseline = File(expected.path)
        if (!baseline.isFile) return@comparator ImageMismatch("there is no such image yet", actual)
        val wanted = baseline.readText()
        if (wanted == returned) return@comparator null

        val want = wanted.split("\n")
        val got = returned.split("\n")
        val line = got.indices.firstOrNull { it >= want.size || got[it] != want[it] } ?: got.size
        ImageMismatch("differs from line ${line + 1}", actual)
    }
}
