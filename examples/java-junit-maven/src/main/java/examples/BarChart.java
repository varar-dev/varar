package examples;

import java.util.List;

public final class BarChart {

    private BarChart() {}

    private static final int BAR = 16;
    private static final int GAP = 8;
    private static final int UNIT = 8;

    /** A bar per value, as an SVG document. */
    public static String barChart(List<Integer> values) {
        int tallest = values.stream().mapToInt(Integer::intValue).max().orElse(0);
        int width = GAP + values.size() * (BAR + GAP);
        int height = GAP + Math.max(0, tallest) * UNIT + GAP;
        StringBuilder svg = new StringBuilder();
        svg.append("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"")
                .append(width)
                .append("\" height=\"")
                .append(height)
                .append("\">\n");
        for (int i = 0; i < values.size(); i++) {
            int value = values.get(i);
            int x = GAP + i * (BAR + GAP);
            int y = height - GAP - value * UNIT;
            svg.append("  <rect x=\"")
                    .append(x)
                    .append("\" y=\"")
                    .append(y)
                    .append("\" width=\"")
                    .append(BAR)
                    .append("\" height=\"")
                    .append(value * UNIT)
                    .append("\" fill=\"#2662a8\"/>\n");
        }
        return svg.append("</svg>\n").toString();
    }
}
