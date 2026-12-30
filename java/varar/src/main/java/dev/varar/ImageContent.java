package dev.varar;

import java.nio.charset.StandardCharsets;

/**
 * An image a comparator hands back (ADR 0023): what it is, and its bytes. Varar writes it under
 * {@code .varar/artifacts/} and names it in the run result.
 */
public record ImageContent(String mediaType, byte[] bytes) {

    /** Text as an image — an SVG, say — in UTF-8. */
    public static ImageContent ofText(String mediaType, String text) {
        return new ImageContent(mediaType, text.getBytes(StandardCharsets.UTF_8));
    }
}
