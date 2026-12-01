package dev.varar.core;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Port of typescript/packages/core/tests/span.test.ts. */
class SpanTest {

    @Test
    void spanFromOffsetsComputesLineAndColumnForASingleLineSource() {
        String source = "hello world";
        Span span = Span.spanFromOffsets(source, 6, 11);
        assertEquals(new Span(6, 11, 1, 7, 1, 12), span);
    }

    @Test
    void spanFromOffsetsHandlesMultiLineSources() {
        String source = "line one\nline two\nline three";
        // 'two' starts at offset 14, ends at 17
        Span span = Span.spanFromOffsets(source, 14, 17);
        assertEquals(new Span(14, 17, 2, 6, 2, 9), span);
    }

    @Test
    void spanFromOffsetsHandlesARangeCrossingANewline() {
        String source = "ab\ncd";
        // From offset 1 ('b') to 4 ('d')
        Span span = Span.spanFromOffsets(source, 1, 4);
        assertEquals(new Span(1, 4, 1, 2, 2, 2), span);
    }

    @Test
    void spanFromOffsetsHandlesAstralCharsNatively() {
        String s = "a😀b"; // 😀 is a surrogate pair: 2 UTF-16 code units
        assertEquals(4, s.length()); // UTF-16 code units, same as JS .length
        Span sp = Span.spanFromOffsets(s, 0, 4);
        assertEquals(0, sp.startOffset());
        assertEquals(4, sp.endOffset());
        assertEquals(1, sp.startLine());
        assertEquals(1, sp.startCol());
        assertEquals(1, sp.endLine());
        assertEquals(5, sp.endCol());
    }

    // The definition the line index must agree with: walk from the first character, counting
    // newlines. Every span cost a walk like this until parsing a long oath took minutes
    // (varar-dev/varar#130); the index answers the same question by binary search. Past the end
    // every position counts as a column, as in the TypeScript reference.
    private static Span.LineCol walk(String source, int offset) {
        int line = 1;
        int col = 1;
        for (int i = 0; i < offset; i++) {
            if (i < source.length() && source.charAt(i) == '\n') {
                line++;
                col = 1;
            } else {
                col++;
            }
        }
        return new Span.LineCol(line, col);
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = '|', quoteCharacter = '"', textBlock = """
                    empty                                          | ""
                    no newline                                     | one line
                    trailing newline                               | "a\\nb\\n"
                    leading and consecutive newlines               | "\\n\\nab\\n\\n\\ncd"
                    CRLF line endings                              | "a\\r\\nbc\\r\\n"
                    accented characters                            | "café\\ncrêpe à\\n"
                    astral characters, counted as two UTF-16 units | "a😀b\\n😀😀\\nc"
                    """)
    void spanAtAgreesWithAWalkFromTheStartAtEveryOffset(String name, String escaped) {
        String source = escaped.replace("\\n", "\n").replace("\\r", "\r");
        Span.LineIndex lines = Span.lineIndex(source);
        // Every offset, including each half of a surrogate pair, and a few outside the source.
        for (int start = -2; start <= source.length() + 2; start++) {
            Span.LineCol expected = walk(source, start);
            assertEquals(expected, lines.lineCol(start), name + " @" + start);
            assertEquals(expected, Span.lineCol(source, start), name + " @" + start);
            for (int end = Math.max(start, 0); end <= source.length() + 2; end++) {
                Span.LineCol endExpected = walk(source, end);
                Span span =
                        new Span(start, end, expected.line(), expected.col(), endExpected.line(), endExpected.col());
                assertEquals(span, Span.spanAt(lines, start, end), name + " @" + start + ".." + end);
                assertEquals(span, Span.spanFromOffsets(source, start, end), name + " @" + start + ".." + end);
            }
        }
    }

    @Test
    void lineIndexCountsEveryLineIncludingAnEmptyLastOne() {
        Span.LineIndex lines = Span.lineIndex("a\n\nb\n");
        assertEquals(4, lines.lineCount());
        assertEquals(0, lines.lineStart(1));
        assertEquals(2, lines.lineStart(2));
        assertEquals(3, lines.lineStart(3));
        assertEquals(5, lines.lineStart(4));
    }
}
