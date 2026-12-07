package dev.varar.config;

import java.util.List;

/**
 * A group's selector, as declared in {@code varar.config.json} (ADR 0020). {@link Glob} has the
 * {@code docs} shape; {@link File} names a selection file; {@link Tag} lists tag names.
 */
public sealed interface Selector {

    /** Selects every example in an oath the globs match. */
    record Glob(List<String> include, List<String> exclude) implements Selector {
        public Glob {
            include = List.copyOf(include);
            exclude = List.copyOf(exclude);
        }
    }

    /** Selects the examples a selection file lists. */
    record File(String path) implements Selector {}

    /** Selects an example carrying at least one of the tags. */
    record Tag(List<String> tags) implements Selector {
        public Tag {
            tags = List.copyOf(tags);
        }
    }
}
