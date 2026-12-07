package dev.varar.core;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Selectors (ADR 0020): what a group is made of — port of {@code
 * typescript/packages/core/src/select.ts}. Each is a pure function from the project's planned
 * examples to a subset of them. The shell does the reading — the config, the selection file's
 * text, the oath paths a glob matches — and passes the results in.
 */
public final class Select {

    private Select() {}

    /**
     * An example as a selector sees it: the oath it is in (project-relative, forward slashes — the
     * same spelling {@code varar.lock} uses), its key, its tags.
     */
    public interface Selectable {
        String oathPath();

        String key();

        List<String> tags();
    }

    /** A plain {@link Selectable}. */
    public record Example(String oathPath, String key, List<String> tags) implements Selectable {
        public Example {
            tags = List.copyOf(tags);
        }
    }

    /** A selector with everything outside the core already read. */
    public sealed interface ResolvedSelector {}

    /** The oath paths a {@code glob} selector's include/exclude globs match, resolved like {@code docs}. */
    public record Glob(List<String> oathPaths) implements ResolvedSelector {
        public Glob {
            oathPaths = List.copyOf(oathPaths);
        }
    }

    /** A selection file: its path (for messages) and its text. */
    public record File(String path, String text) implements ResolvedSelector {}

    /** Tag names, any one of which selects an example. */
    public record Tag(List<String> tags) implements ResolvedSelector {
        public Tag {
            tags = List.copyOf(tags);
        }
    }

    /**
     * A selection file line that selects nothing (ADR 0020 §3): the selection must never shrink
     * quietly, so the group fails instead. One error carries every such line, one per message line,
     * in file order.
     */
    public static final class SelectionException extends RuntimeException {
        public SelectionException(String message) {
            super(message);
        }
    }

    /** The examples {@code selector} picks, in the order given. */
    public static <E extends Selectable> List<E> selectExamples(ResolvedSelector selector, List<E> examples) {
        return switch (selector) {
            case Glob g -> {
                Set<String> paths = Set.copyOf(g.oathPaths());
                yield examples.stream()
                        .filter(ex -> paths.contains(ex.oathPath()))
                        .toList();
            }
            case Tag t -> {
                Set<String> tags = Set.copyOf(t.tags());
                yield examples.stream()
                        .filter(ex -> ex.tags().stream().anyMatch(tags::contains))
                        .toList();
            }
            case File f -> selectByFile(f.path(), f.text(), examples);
        };
    }

    /**
     * A selection file has the lines of {@code varar.lock} (ADR 0017), without its header: {@code
     * path<TAB>key} selects that example, a path alone the whole oath. Blank lines and {@code #}
     * lines are ignored; order and duplicates don't matter.
     */
    private static <E extends Selectable> List<E> selectByFile(String file, String text, List<E> examples) {
        Set<String> wholeOaths = new HashSet<>();
        Set<String> keys = new HashSet<>();
        List<String> errors = new ArrayList<>();
        String[] lines = text.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i].endsWith("\r") ? lines[i].substring(0, lines[i].length() - 1) : lines[i];
            if (line.strip().isEmpty() || line.startsWith("#")) continue;
            String where = file + ":" + (i + 1);
            int tab = line.indexOf('\t');
            if (tab == -1) {
                String path = line;
                if (examples.stream().noneMatch(ex -> ex.oathPath().equals(path))) {
                    errors.add(where + ": no example is in " + path);
                }
                wholeOaths.add(path);
                continue;
            }
            String path = line.substring(0, tab);
            String key = line.substring(tab + 1);
            if (examples.stream()
                    .noneMatch(ex -> ex.oathPath().equals(path) && ex.key().equals(key))) {
                errors.add(where + ": no example in " + path + " has the key \"" + key + "\"");
            }
            keys.add(path + "\t" + key);
        }
        if (!errors.isEmpty()) throw new SelectionException(String.join("\n", errors));
        return examples.stream()
                .filter(ex -> wholeOaths.contains(ex.oathPath()) || keys.contains(ex.oathPath() + "\t" + ex.key()))
                .toList();
    }
}
