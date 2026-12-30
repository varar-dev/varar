package dev.varar.core;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * What an image block's target says about the image (ADR 0023): whether it is a file beside the
 * oath, and its media type, read off the extension from one fixed table. Pure: no file is opened.
 * Port of {@code typescript/packages/core/src/media-type.ts}.
 */
public final class MediaType {

    private MediaType() {}

    private static final Map<String, String> BY_EXTENSION = new LinkedHashMap<>();

    static {
        BY_EXTENSION.put("png", "image/png");
        BY_EXTENSION.put("jpg", "image/jpeg");
        BY_EXTENSION.put("jpeg", "image/jpeg");
        BY_EXTENSION.put("gif", "image/gif");
        BY_EXTENSION.put("webp", "image/webp");
        BY_EXTENSION.put("avif", "image/avif");
        BY_EXTENSION.put("svg", "image/svg+xml");
        BY_EXTENSION.put("bmp", "image/bmp");
        BY_EXTENSION.put("tif", "image/tiff");
        BY_EXTENSION.put("tiff", "image/tiff");
    }

    /** A scheme ({@code https:}), a path from the root, or a Windows path: not relative to the oath. */
    private static final Pattern NOT_RELATIVE =
            Pattern.compile("^([a-z][a-z0-9+.-]*:|/|\\\\)", Pattern.CASE_INSENSITIVE);

    public static boolean isRelativeFile(String target) {
        return !target.isEmpty() && !NOT_RELATIVE.matcher(target).find();
    }

    /** The media type a target's extension says, or null when it says nothing. */
    public static String mediaTypeOf(String target) {
        String name = target.substring(target.lastIndexOf('/') + 1);
        int dot = name.lastIndexOf('.');
        if (dot <= 0) return null;
        return BY_EXTENSION.get(name.substring(dot + 1).toLowerCase(Locale.ROOT));
    }

    /** The extension a produced file of this media type gets; {@code bin} for one the table lacks. */
    public static String extensionOf(String mediaType) {
        String lower = mediaType.toLowerCase(Locale.ROOT);
        for (Map.Entry<String, String> entry : BY_EXTENSION.entrySet()) {
            if (entry.getValue().equals(lower)) return entry.getKey();
        }
        return "bin";
    }
}
