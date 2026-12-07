package dev.varar.runner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import dev.varar.config.Config;
import dev.varar.config.Selector;
import dev.varar.core.Plan;
import dev.varar.core.Reference;
import dev.varar.core.Select;
import dev.varar.runner.fixtures.WidgetSteps;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The shell half of ADR 0020 — port of {@code typescript/packages/runner/tests/group.test.ts}. */
class GroupTest {

    private static Config withGroups(Map<String, Selector> groups) {
        return new Config(List.of(), List.of(), List.of(), Map.of(), groups);
    }

    @Test
    void vararGroupUnsetOrEmptyPicksNoGroup() {
        assertNull(Group.fromEnv(Map.of()));
        assertNull(Group.fromEnv(Map.of("VARAR_GROUP", "")));
        assertEquals("browser", Group.fromEnv(Map.of("VARAR_GROUP", "browser")));
    }

    @Test
    void anUndeclaredGroupNamesTheDeclaredOnes(@TempDir Path root) {
        Group.GroupException none = assertThrows(
                Group.GroupException.class, () -> Group.resolve(root, withGroups(Map.of()), "nope", List.of()));
        assertEquals("VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)", none.getMessage());

        Map<String, Selector> groups = new LinkedHashMap<>();
        groups.put("sql", new Selector.Tag(List.of("a")));
        groups.put("browser", new Selector.Tag(List.of("b")));
        Group.GroupException some = assertThrows(
                Group.GroupException.class, () -> Group.resolve(root, withGroups(groups), "nope", List.of()));
        assertEquals(
                "VARAR_GROUP=nope names no group in varar.config.json (declared: browser, sql)", some.getMessage());
    }

    @Test
    void aGlobGroupSelectsOnlyDiscoveredOathsItsGlobsMatch(@TempDir Path root) throws Exception {
        Files.createDirectories(root.resolve("varar/sql"));
        Files.writeString(root.resolve("varar/sql/a.md"), "");
        Files.writeString(root.resolve("varar/sql/wip.md"), "");
        Files.writeString(root.resolve("varar/b.md"), "");
        Select.ResolvedSelector selector = Group.resolve(
                root,
                withGroups(Map.of("sql", new Selector.Glob(List.of("varar/sql/**"), List.of()))),
                "sql",
                List.of("varar/sql/a.md", "varar/b.md"));
        assertEquals(new Select.Glob(List.of("varar/sql/a.md")), selector);
    }

    @Test
    void aFileGroupReadsItsSelectionFileAndAMissingOneIsAnError(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("b.select"), "varar/a.md\n");
        assertEquals(
                new Select.File("b.select", "varar/a.md\n"),
                Group.resolve(
                        root, withGroups(Map.of("browser", new Selector.File("b.select"))), "browser", List.of()));
        Group.GroupException missing = assertThrows(
                Group.GroupException.class,
                () -> Group.resolve(root, withGroups(Map.of("x", new Selector.File("gone.select"))), "x", List.of()));
        assertEquals("gone.select: the selection file of group \"x\" does not exist", missing.getMessage());
    }

    @Test
    void anOathsShareOfASelectionFileKeepsItsOwnLinesAtTheirLineNumbers() {
        String text = "# c\nvarar/a.md\tA\nvarar/b.md\nvarar/gone.md\n";
        assertEquals("\nvarar/a.md\tA\n\n\n", Group.keepLines(text, "varar/a.md"::equals));
        Set<String> known = Set.of("varar/a.md", "varar/b.md");
        assertEquals("\n\n\nvarar/gone.md\n", Group.keepLines(text, oath -> !known.contains(oath)));
    }

    @Test
    void aSelectionFileLineNamingNoDiscoveredOathFailsOnce() {
        Select.File file = new Select.File("b.select", "varar/a.md\nvarar/gone.md\n");
        Select.SelectionException error =
                assertThrows(Select.SelectionException.class, () -> Group.checkStrayLines(file, List.of("varar/a.md")));
        assertEquals("b.select:2: no example is in varar/gone.md", error.getMessage());
        Group.checkStrayLines(new Select.Tag(List.of("smoke")), List.of());
    }

    @Test
    void selectedKeysPicksTheTaggedExamplesOfOneOath() {
        StepLoader.LoadedSteps loaded =
                StepLoader.loadSteps(List.of(WidgetSteps.class.getName()), GroupTest.class.getClassLoader());
        String source = "# Widgets\n\n<!-- @smoke -->\nI have 3 widgets. I should have 3 widgets.\n\n---\n\n"
                + "I have 9 widgets. I should have 9 widgets.\n";
        Plan.ExecutionPlan plan = Run.planOath("varar/w.md", source, loaded.registry(), Reference.emptyWorkspace());
        List<Plan.PlannedExample> examples = plan.examples();
        assertEquals(2, examples.size());
        assertEquals(
                Set.of(examples.get(0).key()),
                Group.selectedKeys(new Select.Tag(List.of("smoke")), "varar/w.md", examples));
    }

    @Test
    void selectedKeysFailsWhenALineOfThisOathSelectsNothing() {
        StepLoader.LoadedSteps loaded =
                StepLoader.loadSteps(List.of(WidgetSteps.class.getName()), GroupTest.class.getClassLoader());
        Plan.ExecutionPlan plan = Run.planOath(
                "varar/w.md",
                "# Widgets\n\nI have 3 widgets. I should have 3 widgets.\n",
                loaded.registry(),
                Reference.emptyWorkspace());
        // Another oath's line is not this oath's business: only its own share is checked here.
        Select.File file = new Select.File("b.select", "varar/other.md\nvarar/w.md\tno such key\n");
        Select.SelectionException error = assertThrows(
                Select.SelectionException.class, () -> Group.selectedKeys(file, "varar/w.md", plan.examples()));
        assertEquals("b.select:2: no example in varar/w.md has the key \"no such key\"", error.getMessage());
    }

    @Test
    void aGroupRunWritesItsResultUnderVararGroup(@TempDir Path root) {
        assertEquals(
                root.resolve(".varar/browser/varar/a.md.json"), Results.resultFilePath(root, "varar/a.md", "browser"));
        assertEquals(root.resolve(".varar/varar/a.md.json"), Results.resultFilePath(root, "varar/a.md", null));
    }
}
