package examples

private const val BAR = 16
private const val GAP = 8
private const val UNIT = 8

/** A bar per value, as an SVG document. */
fun barChart(values: List<Int>): String {
    val width = GAP + values.size * (BAR + GAP)
    val height = GAP + maxOf(0, values.maxOrNull() ?: 0) * UNIT + GAP
    val bars =
        values.withIndex().joinToString("") { (i, value) ->
            val x = GAP + i * (BAR + GAP)
            val y = height - GAP - value * UNIT
            "  <rect x=\"$x\" y=\"$y\" width=\"$BAR\" height=\"${value * UNIT}\" fill=\"#2662a8\"/>\n"
        }
    return "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"$width\" height=\"$height\">\n$bars</svg>\n"
}
