package dev.varar.runner;

import dev.varar.config.Config;
import dev.varar.config.Selector;
import dev.varar.core.Plan;
import dev.varar.core.Select;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * The shell half of ADR 0020 — port of {@code typescript/packages/runner/src/group.ts}: which
 * group this run picked, and its selector with everything outside the core already read. The
 * core's {@link Select#selectExamples} does the picking.
 */
public final class Group {

    private Group() {}

    /**
     * A group the run cannot use: one the config does not declare, or whose selection file does
     * not exist. The run must fail before any example runs — never fall back to running
     * everything, or nothing.
     */
    public static final class GroupException extends RuntimeException {
        public GroupException(String message) {
            super(message);
        }
    }

    /** The group {@code VARAR_GROUP} names in this process's environment; see {@link #fromEnv(Map)}. */
    public static String fromEnv() {
        return fromEnv(System.getenv());
    }

    /**
     * The group {@code VARAR_GROUP} names, or {@code null} when it is unset or empty — then every
     * example runs.
     */
    public static String fromEnv(Map<String, String> env) {
        String group = env.get("VARAR_GROUP");
        return group == null || group.isEmpty() ? null : group;
    }

    /** The message of a run that picks a group the config does not declare. */
    public static String unknownGroupMessage(String group, List<String> declared) {
        List<String> names = declared.stream().sorted().toList();
        return "VARAR_GROUP=" + group + " names no group in varar.config.json"
                + (names.isEmpty() ? " (it declares no groups)" : " (declared: " + String.join(", ", names) + ")");
    }

    /**
     * The selector of {@code group}, resolved against the project at {@code root}:
     *
     * <ul>
     *   <li>glob: the discovered oaths its globs match, as {@code docs} is matched;
     *   <li>file: the selection file's text;
     *   <li>tag: the tags.
     * </ul>
     *
     * @param oathPaths the discovered oaths (POSIX, relative to {@code root}): a glob never selects
     *     an oath {@code docs} does not discover
     * @throws GroupException for an undeclared group or a missing selection file
     */
    public static Select.ResolvedSelector resolve(Path root, Config config, String group, List<String> oathPaths) {
        Selector selector = config.groups().get(group);
        if (selector == null) {
            throw new GroupException(
                    unknownGroupMessage(group, List.copyOf(config.groups().keySet())));
        }
        return switch (selector) {
            case Selector.Glob glob -> {
                Set<String> discovered = Set.copyOf(oathPaths);
                List<String> matched = Discovery.findOaths(glob.include(), glob.exclude(), root).stream()
                        .map(p -> relPosix(root, p))
                        .filter(discovered::contains)
                        .toList();
                yield new Select.Glob(matched);
            }
            case Selector.File file -> {
                Path abs = root.resolve(file.path());
                if (!Files.isRegularFile(abs)) {
                    throw new GroupException(
                            file.path() + ": the selection file of group \"" + group + "\" does not exist");
                }
                try {
                    yield new Select.File(file.path(), Files.readString(abs, StandardCharsets.UTF_8));
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            }
            case Selector.Tag tag -> new Select.Tag(tag.tags());
        };
    }

    /**
     * Fails a file selector whose lines name an oath that is not among {@code oathPaths} (the
     * discovered ones): such a line belongs to no oath's share, so no oath would report it. Checked
     * once, before any example runs. Other selectors pass.
     *
     * @throws Select.SelectionException naming every such line
     */
    public static void checkStrayLines(Select.ResolvedSelector selector, List<String> oathPaths) {
        if (selector instanceof Select.File file) {
            Set<String> known = Set.copyOf(oathPaths);
            Select.selectExamples(
                    new Select.File(file.path(), keepLines(file.text(), oath -> !known.contains(oath))),
                    List.<Select.Example>of());
        }
    }

    /**
     * The keys of {@code oathPath}'s examples the group selects. An adapter plans one oath at a
     * time, so a selection file is reduced to this oath's own lines first (line numbers stay those
     * of the file, so messages still point at the right line).
     *
     * @throws Select.SelectionException when a line of this oath selects nothing
     */
    public static Set<String> selectedKeys(
            Select.ResolvedSelector selector, String oathPath, List<Plan.PlannedExample> examples) {
        Select.ResolvedSelector share = selector instanceof Select.File file
                ? new Select.File(file.path(), keepLines(file.text(), oathPath::equals))
                : selector;
        List<Select.Example> selectable = examples.stream()
                .map(ex -> new Select.Example(oathPath, ex.key(), ex.tags()))
                .toList();
        return Select.selectExamples(share, selectable).stream()
                .map(Select.Example::key)
                .collect(Collectors.toUnmodifiableSet());
    }

    /** Blanks every line whose oath {@code keep} rejects; blank and {@code #} lines are blanked too. */
    static String keepLines(String text, Predicate<String> keep) {
        String[] lines = text.split("\n", -1);
        List<String> out = new ArrayList<>(lines.length);
        for (String line : lines) {
            String oath = lineOath(line);
            out.add(oath != null && keep.test(oath) ? line : "");
        }
        return String.join("\n", out);
    }

    /** The oath a selection file line names, or {@code null} for a blank or {@code #} line. */
    private static String lineOath(String raw) {
        String line = raw.endsWith("\r") ? raw.substring(0, raw.length() - 1) : raw;
        if (line.strip().isEmpty() || line.startsWith("#")) return null;
        int tab = line.indexOf('\t');
        return tab == -1 ? line : line.substring(0, tab);
    }

    private static String relPosix(Path root, Path path) {
        return root.toAbsolutePath()
                .normalize()
                .relativize(path.toAbsolutePath().normalize())
                .toString()
                .replace('\\', '/');
    }
}
