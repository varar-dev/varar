package example

import (
	"fmt"
	"strings"
)

const (
	barWidth = 16
	barGap   = 8
	barUnit  = 8
)

// BarChart draws a bar per value, as an SVG document.
func BarChart(values []int) string {
	tallest := 0
	for _, value := range values {
		tallest = max(tallest, value)
	}
	width := barGap + len(values)*(barWidth+barGap)
	height := barGap + tallest*barUnit + barGap
	var svg strings.Builder
	fmt.Fprintf(&svg, "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"%d\" height=\"%d\">\n", width, height)
	for i, value := range values {
		x := barGap + i*(barWidth+barGap)
		y := height - barGap - value*barUnit
		fmt.Fprintf(&svg, "  <rect x=\"%d\" y=\"%d\" width=\"%d\" height=\"%d\" fill=\"#2662a8\"/>\n",
			x, y, barWidth, value*barUnit)
	}
	svg.WriteString("</svg>\n")
	return svg.String()
}
