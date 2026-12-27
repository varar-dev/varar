package dev.varar.config;

import dev.varar.core.Diagnostics;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;

/**
 * The parsed varar.config.json — the single shared config file for all var
 * tools across every language port. Same field semantics everywhere:
 * {@code docs.include} has no default (empty discovers nothing),
 * {@code docs.exclude} removes matches, both are plain globs (no {@code !}
 * prefix); {@code steps} globs step-definition files; {@code snippets} maps
 * language id to snippet template; {@code groups} maps a group name to its {@link Selector}
 * (ADR 0020), in declaration order; {@code diagnostics} maps a configurable diagnostic's code to its
 * level, sparsely — a code the file does not name is absent, and the planner gives it its default.
 * Contract: conformance/config/README.md. All keys optional; unknown
 * keys, wrong types, and malformed JSON fail loudly (a typo'd config must
 * never silently discover nothing); a {@code $schema} key is ignored.
 */
public record Config(
        List<String> docsInclude,
        List<String> docsExclude,
        List<String> steps,
        Map<String, String> snippets,
        Map<String, Selector> groups,
        Map<String, Diagnostics.DiagnosticLevel> diagnostics) {

    private static final Set<String> KNOWN_KEYS =
            Set.of("$schema", "docs", "steps", "snippets", "groups", "diagnostics");
    private static final Set<String> KNOWN_DOCS_KEYS = Set.of("include", "exclude");

    /** A group name and a tag name share one spelling (ADR 0020). */
    private static final Pattern NAME = Pattern.compile("^[a-z0-9][a-z0-9-]*$");

    private static final Map<String, List<String>> SELECTOR_KEYS = Map.of(
            "glob", List.of("select", "include", "exclude"),
            "file", List.of("select", "path"),
            "tag", List.of("select", "tags"));

    public Config {
        docsInclude = List.copyOf(docsInclude);
        docsExclude = List.copyOf(docsExclude);
        steps = List.copyOf(steps);
        snippets = Map.copyOf(snippets);
        groups = Collections.unmodifiableMap(new LinkedHashMap<>(groups));
        diagnostics = Collections.unmodifiableMap(new LinkedHashMap<>(diagnostics));
    }

    /** A config that leaves every diagnostic at its default level. */
    public Config(
            List<String> docsInclude,
            List<String> docsExclude,
            List<String> steps,
            Map<String, String> snippets,
            Map<String, Selector> groups) {
        this(docsInclude, docsExclude, steps, snippets, groups, Map.of());
    }

    /** A config with no groups. */
    public Config(
            List<String> docsInclude, List<String> docsExclude, List<String> steps, Map<String, String> snippets) {
        this(docsInclude, docsExclude, steps, snippets, Map.of());
    }

    public static Config empty() {
        return new Config(List.of(), List.of(), List.of(), Map.of(), Map.of());
    }

    /** Reads {@code <root>/varar.config.json}; a missing file is the empty config. */
    public static Config load(Path root) {
        Path path = root.resolve("varar.config.json");
        if (!Files.isRegularFile(path)) return empty();
        String text;
        try {
            text = Files.readString(path, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new IllegalArgumentException(path + ": " + e.getMessage(), e);
        }
        return parse(text, path.toString());
    }

    /** Pure parse of the config TEXT; {@code sourceName} prefixes every error message. */
    public static Config parse(String jsonText, String sourceName) {
        Object data;
        try {
            data = Json.parse(jsonText);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException(sourceName + ": invalid JSON: " + e.getMessage(), e);
        }
        if (!(data instanceof Map<?, ?> map)) {
            throw new IllegalArgumentException(sourceName + ": top level must be an object");
        }
        Set<String> unknown = new TreeSet<>();
        for (Object key : map.keySet()) {
            if (!KNOWN_KEYS.contains((String) key)) unknown.add((String) key);
        }
        if (!unknown.isEmpty()) {
            throw new IllegalArgumentException(sourceName + ": unknown key(s): " + String.join(", ", unknown));
        }
        List<String> docsInclude = List.of();
        List<String> docsExclude = List.of();
        Object docs = map.get("docs");
        if (docs != null) {
            if (!(docs instanceof Map<?, ?> docsMap)) {
                throw new IllegalArgumentException(sourceName + ": 'docs' must be an object");
            }
            Set<String> unknownDocs = new TreeSet<>();
            for (Object key : docsMap.keySet()) {
                if (!KNOWN_DOCS_KEYS.contains((String) key)) unknownDocs.add((String) key);
            }
            if (!unknownDocs.isEmpty()) {
                throw new IllegalArgumentException(
                        sourceName + ": unknown docs key(s): " + String.join(", ", unknownDocs));
            }
            docsInclude = stringList(docsMap.get("include"), "docs.include", sourceName);
            docsExclude = stringList(docsMap.get("exclude"), "docs.exclude", sourceName);
        }
        Map<String, String> snippets = new LinkedHashMap<>();
        Object rawSnippets = map.get("snippets");
        if (rawSnippets != null) {
            if (!(rawSnippets instanceof Map<?, ?> snippetsMap)) {
                throw new IllegalArgumentException(sourceName + ": 'snippets' must be an object of strings");
            }
            for (Map.Entry<?, ?> entry : snippetsMap.entrySet()) {
                if (!(entry.getValue() instanceof String value)) {
                    throw new IllegalArgumentException(sourceName + ": 'snippets' must be an object of strings");
                }
                snippets.put((String) entry.getKey(), value);
            }
        }
        return new Config(
                docsInclude,
                docsExclude,
                stringList(map.get("steps"), "steps", sourceName),
                snippets,
                parseGroups(map.get("groups"), sourceName),
                parseDiagnostics(map.get("diagnostics"), sourceName));
    }

    /**
     * {@code diagnostics} maps a configurable diagnostic's code to its level. A code that is not
     * configurable, or a level that is not one of the three, fails: a typo here would otherwise
     * leave the default in force unnoticed.
     */
    private static Map<String, Diagnostics.DiagnosticLevel> parseDiagnostics(Object value, String sourceName) {
        if (value == null) return Map.of();
        if (!(value instanceof Map<?, ?> raw)) {
            throw new IllegalArgumentException(sourceName + ": 'diagnostics' must be an object");
        }
        Set<String> known = new TreeSet<>(Diagnostics.DEFAULT_DIAGNOSTIC_LEVELS.keySet());
        Map<String, Diagnostics.DiagnosticLevel> levels = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : raw.entrySet()) {
            String code = (String) entry.getKey();
            if (!known.contains(code)) {
                throw new IllegalArgumentException(sourceName + ": unknown key 'diagnostics." + code + "' (known: "
                        + String.join(", ", known) + ")");
            }
            Diagnostics.DiagnosticLevel level = Diagnostics.DiagnosticLevel.fromWire(entry.getValue());
            if (level == null) {
                throw new IllegalArgumentException(
                        sourceName + ": 'diagnostics." + code + "' must be one of off, warn, error");
            }
            levels.put(code, level);
        }
        return levels;
    }

    private static Map<String, Selector> parseGroups(Object value, String sourceName) {
        if (value == null) return Map.of();
        if (!(value instanceof Map<?, ?> groupsMap)) {
            throw new IllegalArgumentException(sourceName + ": 'groups' must be an object");
        }
        Map<String, Selector> groups = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : groupsMap.entrySet()) {
            String name = (String) entry.getKey();
            String where = "groups." + name;
            if (!NAME.matcher(name).matches()) {
                throw new IllegalArgumentException(sourceName + ": group name '" + name
                        + "' must be lower-case letters, digits and hyphens, not starting with a hyphen");
            }
            if (!(entry.getValue() instanceof Map<?, ?> raw)) {
                throw new IllegalArgumentException(sourceName + ": '" + where + "' must be an object");
            }
            Object select = raw.get("select");
            List<String> known = select instanceof String s ? SELECTOR_KEYS.get(s) : null;
            if (known == null) {
                throw new IllegalArgumentException(
                        sourceName + ": '" + where + ".select' must be one of glob, file, tag");
            }
            for (Object key : raw.keySet()) {
                if (!known.contains((String) key)) {
                    throw new IllegalArgumentException(
                            sourceName + ": unknown key '" + where + "." + key + "' (known for " + select + ": "
                                    + String.join(", ", known.subList(1, known.size())) + ")");
                }
            }
            Selector selector =
                    switch ((String) select) {
                        case "glob" -> {
                            if (raw.get("include") == null) {
                                throw new IllegalArgumentException(
                                        sourceName + ": '" + where + ".include' is required");
                            }
                            yield new Selector.Glob(
                                    stringList(raw.get("include"), where + ".include", sourceName),
                                    stringList(raw.get("exclude"), where + ".exclude", sourceName));
                        }
                        case "file" -> {
                            if (!(raw.get("path") instanceof String path) || path.isEmpty()) {
                                throw new IllegalArgumentException(
                                        sourceName + ": '" + where + ".path' must be a non-empty string");
                            }
                            yield new Selector.File(path);
                        }
                        default -> {
                            if (raw.get("tags") == null) {
                                throw new IllegalArgumentException(sourceName + ": '" + where + ".tags' is required");
                            }
                            List<String> tags = stringList(raw.get("tags"), where + ".tags", sourceName);
                            for (String tag : tags) {
                                if (!NAME.matcher(tag).matches()) {
                                    throw new IllegalArgumentException(sourceName + ": tag '" + tag + "' in '" + where
                                            + ".tags' must be lower-case letters, digits and hyphens,"
                                            + " not starting with a hyphen");
                                }
                            }
                            yield new Selector.Tag(tags);
                        }
                    };
            groups.put(name, selector);
        }
        return groups;
    }

    private static List<String> stringList(Object value, String key, String sourceName) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list)) {
            throw new IllegalArgumentException(sourceName + ": '" + key + "' must be an array of strings");
        }
        List<String> out = new ArrayList<>(list.size());
        for (Object item : list) {
            if (!(item instanceof String s)) {
                throw new IllegalArgumentException(sourceName + ": '" + key + "' must be an array of strings");
            }
            out.add(s);
        }
        return List.copyOf(out);
    }
}
