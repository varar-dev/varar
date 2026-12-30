package varar;

import dev.varar.ImageContent;
import dev.varar.ImageMismatch;
import dev.varar.State;
import dev.varar.StepDefinitions;
import dev.varar.Steps;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

/**
 * Varar compares no images itself. This is the project's comparator for SVG: it reads the image
 * the oath points at and compares it, as text, with the SVG a sensor returned. When they differ it
 * hands back what the sensor drew; Varar writes that under .varar/artifacts/ and names it in the
 * run result.
 */
public final class SvgComparatorSteps implements StepDefinitions<State.Empty> {

    @Override
    public void register(Steps<State.Empty> s) {
        s.comparator("image/svg+xml", (expected, returned) -> {
            if (!(returned instanceof String drawn)) {
                throw new IllegalArgumentException("a sensor followed by an SVG must return the SVG as text");
            }
            ImageContent actual = ImageContent.ofText("image/svg+xml", drawn);
            Path baseline = Path.of(expected.path());
            if (!Files.isRegularFile(baseline)) {
                return Optional.of(new ImageMismatch("there is no such image yet", actual));
            }
            String wanted = Files.readString(baseline);
            if (wanted.equals(drawn)) return Optional.empty();

            String[] want = wanted.split("\n", -1);
            String[] got = drawn.split("\n", -1);
            int line = got.length;
            for (int i = 0; i < got.length; i++) {
                if (i >= want.length || !got[i].equals(want[i])) {
                    line = i;
                    break;
                }
            }
            return Optional.of(new ImageMismatch("differs from line " + (line + 1), actual));
        });
    }
}
