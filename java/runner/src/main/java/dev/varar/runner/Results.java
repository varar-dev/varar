package dev.varar.runner;

import dev.varar.core.CellMismatch;
import dev.varar.core.Failure;
import dev.varar.core.Hash;
import dev.varar.core.JsonWriter;
import dev.varar.core.Result;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Persists run results for the language server (ADR 0014) — the shell half of the contract the
 * core builds the payload for. Writes {@code <root>/.varar/<oathPath>.json}, which the
 * (language-neutral) LSP reads to turn a failure into an editor diagnostic.
 *
 * <p>Lives in the runner so every adapter on the JVM — JUnit, Kotest — feeds the same collector and
 * cannot drift from each other, or from the TypeScript reporter this is a port of.
 */
public final class Results {

    private final Map<String, String> sources = new LinkedHashMap<>();
    private final Map<String, List<Result.ExampleResult>> examples = new LinkedHashMap<>();

    /** Per oath: the other documents its steps were spliced in from (ADR 0016), path → source. */
    private final Map<String, Map<String, String>> documents = new LinkedHashMap<>();

    /** The files failures produced (ADR 0023), not yet written. */
    private final List<CellMismatch.FileContent> produced = new ArrayList<>();

    /** The group this run picked (ADR 0020), or {@code null} when it ran every example. */
    private final String group;

    /** A collector for a run that picked no group. */
    public Results() {
        this(null);
    }

    /**
     * A collector for a run that picked {@code group} with {@code VARAR_GROUP} (ADR 0020), or
     * {@code null} for none: every payload it writes names the group, under {@code .varar/<group>/}.
     */
    public Results(String group) {
        this.group = group;
    }

    /** {@code <root>/.varar/<oathPath>.json} — the file the LSP watches. */
    public static Path resultFilePath(Path root, String oathPath) {
        return resultFilePath(root, oathPath, null);
    }

    /**
     * As {@link #resultFilePath(Path, String)}, for a run that picked {@code group} (ADR 0020):
     * {@code <root>/.varar/<group>/<oathPath>.json}, so a group run never overwrites the full run's
     * result and each level's verdict can be read side by side. {@code null}: no group.
     */
    public static Path resultFilePath(Path root, String oathPath, String group) {
        Path dir = root.resolve(".varar");
        return (group == null ? dir : dir.resolve(group)).resolve(oathPath + ".json");
    }

    /**
     * Writes one oath's results: 2-space indent plus a trailing newline, matching {@code
     * JSON.stringify(results, null, 2)} in the TypeScript port. A group run's results go under
     * {@code .varar/<group>/}.
     */
    public static Path write(Path root, Result.OathResults results) {
        Path out = resultFilePath(root, results.oathPath(), results.group());
        try {
            Files.createDirectories(out.getParent());
            Files.writeString(out, JsonWriter.stringifyInOrder(Result.toWire(results)) + "\n", StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException("cannot write run results to " + out, e);
        }
        return out;
    }

    /** Accumulates one example's outcome; the oath's file is written once its examples are in. */
    public void record(String oathPath, String source, Result.ExampleResult result) {
        record(oathPath, source, result, Map.of());
    }

    /**
     * As {@link #record(String, String, Result.ExampleResult)}, plus the OTHER documents this
     * oath's steps were spliced in from (ADR 0016), as path → source. Their hashes go in the
     * payload so a consumer can tell a stale failure from a live one.
     */
    public void record(
            String oathPath, String source, Result.ExampleResult result, Map<String, String> referencedSources) {
        sources.put(oathPath, source);
        examples.computeIfAbsent(oathPath, k -> new ArrayList<>()).add(result);
        if (!referencedSources.isEmpty()) {
            documents.computeIfAbsent(oathPath, k -> new TreeMap<>()).putAll(referencedSources);
        }
    }

    /**
     * Writes what has been recorded for {@code oathPath} and forgets it. Passing oaths are written
     * too — a stale file would keep a diagnostic on screen that the run has just cleared.
     */
    public void flush(Path root, String oathPath) {
        writeProduced(root);
        List<Result.ExampleResult> recorded = examples.remove(oathPath);
        if (recorded == null || recorded.isEmpty()) {
            return;
        }
        List<Result.ReferencedDocument> docs = documents.getOrDefault(oathPath, new TreeMap<>()).entrySet().stream()
                .map(e -> new Result.ReferencedDocument(e.getKey(), Hash.hashSource(e.getValue())))
                .toList();
        documents.remove(oathPath);
        write(
                root,
                new Result.OathResults(
                        Result.VERSION,
                        oathPath,
                        Hash.hashSource(sources.get(oathPath)),
                        List.copyOf(recorded),
                        docs,
                        group));
    }

    /** Writes every oath still held — for a runner with no per-file completion hook. */
    /**
     * Keeps the files a failure produced (ADR 0023) — each mismatched image as the sensor
     * returned it, and a picture of the difference — to be written with the results: the run
     * result names them by path, so they are written beside it.
     */
    public void produce(Throwable error) {
        produced.addAll(Failure.producedFiles(error));
    }

    private void writeProduced(Path root) {
        for (CellMismatch.FileContent file : produced) {
            Path out = root.resolve(file.path());
            try {
                Files.createDirectories(out.getParent());
                Files.write(out, file.bytes());
            } catch (IOException e) {
                throw new UncheckedIOException("cannot write " + out, e);
            }
        }
        produced.clear();
    }

    public void flushAll(Path root) {
        writeProduced(root);
        for (String oathPath : List.copyOf(examples.keySet())) {
            flush(root, oathPath);
        }
    }
}
