package dev.varar;

import java.util.Optional;

/**
 * A comparator's answer when two images differ (ADR 0023).
 *
 * @param summary how they differ, in words — it ends the failure message
 * @param actual the image the sensor returned, as a file Varar can write: what the image in the
 *     oath would have to become
 * @param difference a picture of how the two differ, when the comparator can draw one
 */
public record ImageMismatch(String summary, ImageContent actual, Optional<ImageContent> difference) {

    /** A mismatch with no picture of the difference. */
    public ImageMismatch(String summary, ImageContent actual) {
        this(summary, actual, Optional.empty());
    }

    /** A mismatch with a picture of the difference. */
    public ImageMismatch(String summary, ImageContent actual, ImageContent difference) {
        this(summary, actual, Optional.of(difference));
    }
}
