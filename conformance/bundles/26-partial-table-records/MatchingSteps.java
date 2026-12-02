package dev.varar.conformance.bundle26;

import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.util.List;
import java.util.Map;

/**
 * Java sibling of {@code matching.steps.ts} (bundle {@code 26-partial-table-records}).
 *
 * <p>A whole-table check that returns records with only the column it computes (#114): the inputs
 * and the "why" column are for people, and are not checked. A misspelt key names no column, so it
 * is a shape error rather than a row that silently checks nothing.
 */
public final class MatchingSteps implements StepDefinitions<State.Empty> {

    @Override
    public void register(Steps<State.Empty> s) {
        s.sensor(
                "Each pair below is judged on its days alone:",
                (State.Empty state, List<List<String>> rows) -> rows.subList(1, rows.size()).stream()
                        .map(row -> Map.of("verdict", verdict(row.get(0), row.get(1))))
                        .toList());

        s.sensor(
                "Each pair below is judged with a typo:",
                (State.Empty state, List<List<String>> rows) -> rows.subList(1, rows.size()).stream()
                        .map(row -> Map.of("verdcit", "high"))
                        .toList());
    }

    // How far apart the two days are decides the verdict: the same day is high,
    // up to two days medium, three days low, and beyond that no match.
    private static String verdict(String paid, String posted) {
        int days = Math.abs(Integer.parseInt(posted) - Integer.parseInt(paid));
        if (days == 0) return "high";
        if (days <= 2) return "medium";
        if (days == 3) return "low";
        return "no match";
    }
}
