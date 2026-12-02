package dev.varar.runner;

import dev.varar.core.Drift;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * The Node/CLI-equivalent filesystem {@link Drift.BaselineStore}: the committed drift baseline
 * lives at the project root as {@code varar.lock} (ADR 0017). The core owns the format; this
 * adapter only reads and writes the raw text.
 */
public final class BaselineStores {

    private BaselineStores() {}

    /**
     * A store backed by {@code <root>/varar.lock}. It reads a version 2 {@code varar.lock.json}
     * while that is the only baseline, and every write retires that legacy file so the project is
     * left with exactly one.
     */
    public static Drift.BaselineStore file(Path root) {
        Path path = root.resolve(Drift.LOCK_FILE_NAME);
        Path legacy = root.resolve(Drift.LEGACY_LOCK_FILE_NAME);
        return new Drift.BaselineStore() {
            @Override
            public String read() {
                try {
                    if (Files.exists(path)) return Files.readString(path);
                    if (Files.exists(legacy)) return Files.readString(legacy);
                    return null;
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            }

            @Override
            public void write(String contents) {
                try {
                    Files.writeString(path, contents);
                    Files.deleteIfExists(legacy);
                } catch (IOException e) {
                    throw new UncheckedIOException(e);
                }
            }
        };
    }
}
