package dev.varar.core;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The comparator port (ADR 0023) — port of {@code typescript/packages/core/src/comparator.ts}.
 *
 * <p>Varar compares no images itself: a project registers a comparator for a media type, and the
 * core hands it the image the oath points at and whatever the sensor returned, untouched. Pure —
 * the core opens no file; the comparator does all the reading.
 */
public final class Comparators {

    private Comparators() {}

    /**
     * The image an oath points at, as a step and a comparator get it. {@code target} is what the
     * oath says; {@code path} is the file to read — the shell resolved it; {@code mediaType} comes
     * from the file name. {@code title} is null when the image has none.
     */
    public record ImageReference(String target, String path, String mediaType, String alt, String title) {}

    /** An image a comparator hands back: what it is, and its bytes. */
    public record ImageContent(String mediaType, byte[] bytes) {
        /** Text as an image — an SVG, say — in UTF-8. */
        public static ImageContent ofText(String mediaType, String text) {
            return new ImageContent(mediaType, text.getBytes(StandardCharsets.UTF_8));
        }
    }

    /**
     * A comparator's answer when the two images differ. {@code actual} is the image the sensor
     * returned, as a file Varar can write — it is what the image in the oath would have to become.
     * {@code difference} is an optional picture of how the two differ.
     */
    public record ImageMismatch(String summary, ImageContent actual, ImageContent difference) {
        public ImageMismatch(String summary, ImageContent actual) {
            this(summary, actual, null);
        }
    }

    /**
     * Answers null when the two are the same image, an {@link ImageMismatch} when not. Throwing
     * fails the step, as a handler's exception does.
     */
    @FunctionalInterface
    public interface Comparator {
        ImageMismatch compare(ImageReference expected, Object returned) throws Exception;
    }

    /**
     * A comparator as a step file registered it: the media type ({@code image/png}) or whole type
     * ({@code image/*}) it compares, and where.
     */
    public record Registration(String mediaType, Comparator compare, String sourceFile, int sourceLine) {}

    /**
     * The project's comparator wiring is wrong — none registered for the media type, or an image
     * that is not a file in the project. An author mistake, not a difference between two images.
     */
    public static final class ComparatorException extends RuntimeException {
        public ComparatorException(String message) {
            super(message);
        }
    }

    private static final Pattern MEDIA_TYPE_PATTERN =
            Pattern.compile("^[a-z0-9][a-z0-9!#$&^_.+-]*/(\\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$");

    public static boolean isMediaTypePattern(String pattern) {
        return MEDIA_TYPE_PATTERN.matcher(pattern).matches();
    }

    /** The comparator for a media type: the exact one, else the whole type's; null when none. */
    public static Registration find(List<Registration> comparators, String mediaType) {
        int slash = mediaType.indexOf('/');
        String wildcard = slash < 0 ? mediaType : mediaType.substring(0, slash) + "/*";
        for (Registration c : comparators) {
            if (c.mediaType().equals(mediaType)) return c;
        }
        for (Registration c : comparators) {
            if (c.mediaType().equals(wildcard)) return c;
        }
        return null;
    }

    /** The label an image cell carries. */
    public static final String IMAGE_LABEL = "image";

    /** The expected side of an image cell: the file in the oath, which nobody has read. */
    public record ImageFile(String path, String mediaType) {}

    /** Turns a comparator's answer into the cell it describes. */
    public static CellMismatch imageMismatch(
            ImageMismatch answer, ImageReference expected, String cellPath, Span cellSpan, String oathPath) {
        CellMismatch.FileContent actual = file(oathPath, cellSpan, "actual", answer.actual());
        CellMismatch.Difference difference = new CellMismatch.Difference(
                answer.summary(),
                answer.difference() == null ? null : file(oathPath, cellSpan, "difference", answer.difference()));
        return new CellMismatch(
                IMAGE_LABEL,
                cellSpan,
                new CellMismatch.Side(new ImageFile(cellPath, expected.mediaType()), expected.target()),
                new CellMismatch.Side(actual, actual.path()),
                difference);
    }

    private static CellMismatch.FileContent file(String oathPath, Span span, String role, ImageContent content) {
        return new CellMismatch.FileContent(
                producedPath(oathPath, span, role, content.mediaType()), content.mediaType(), content.bytes());
    }

    /** Where a file the run produces goes, relative to the project. */
    public static String producedPath(String oathPath, Span span, String role, String mediaType) {
        return ".varar/artifacts/" + oathPath + "/" + span.startLine() + "-" + role + "."
                + MediaType.extensionOf(mediaType);
    }

    public static ComparatorException noComparator(ImageReference image) {
        return new ComparatorException("no comparator is registered for " + image.mediaType() + " (" + image.target()
                + "): Varar compares no images itself, so the project registers one");
    }
}
