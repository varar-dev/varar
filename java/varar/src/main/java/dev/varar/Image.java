package dev.varar;

import java.util.Optional;

/**
 * The image block after a step (ADR 0023), as the step and the project's comparator get it.
 *
 * <p>An oath can hold a picture: a paragraph that is nothing but {@code ![alt](target "title")}.
 * It belongs to the step before it — it is that step's last argument, and for a sensor its last
 * slot, compared by the comparator the project registered for its media type ({@link
 * Steps#comparator}).
 *
 * @param target the target as the oath writes it, e.g. {@code images/chart.svg}
 * @param path the file to read
 * @param mediaType what the file is, read off its extension, e.g. {@code image/svg+xml}
 * @param alt the alt text
 * @param title the title, when the image has one
 */
public record Image(String target, String path, String mediaType, String alt, Optional<String> title) {}
