package dev.varar.core;

/**
 * Top-level entry point of the pure core: {@code scan} the source into blocks, then {@code
 * structure} those blocks into a {@link Ast.Doc}.
 *
 * <p>Port of {@code typescript/packages/core/src/parse.ts}. That file's {@code plugins} parameter is intentionally
 * out of scope here, mirroring {@link Scanner#scan}, which takes no plugins parameter in this port.
 */
public final class Parse {

    private Parse() {}

    /** Parses {@code source} into a {@link Ast.Doc}: {@code scan} then {@code structure}. */
    public static Ast.Doc parse(String path, String source) {
        // One line index per source, shared by every span the scanner and structurer take.
        Span.LineIndex lineStarts = Span.lineIndex(source);
        return Structurer.structure(path, source, Scanner.scan(source, lineStarts), lineStarts);
    }
}
