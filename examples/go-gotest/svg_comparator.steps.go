package example

import (
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/varar-dev/varar/go/varar"
)

// Varar compares no images itself. This is the project's comparator for SVG:
// it reads the image the oath points at and compares it, as text, with the SVG
// a sensor returned. When they differ it hands back what the sensor drew;
// Varar writes that under .varar/artifacts/ and names it in the run result.
func registerSvgComparator(s *varar.Steps[Ctx]) {
	s.Comparator("image/svg+xml", func(expected varar.Image, returned any) (*varar.ImageMismatch, error) {
		drawn, ok := returned.(string)
		if !ok {
			return nil, errors.New("a sensor followed by an SVG must return the SVG as text")
		}
		actual := varar.ImageContent{MediaType: "image/svg+xml", Bytes: []byte(drawn)}
		baseline, err := os.ReadFile(expected.Path)
		if err != nil {
			return &varar.ImageMismatch{Summary: "there is no such image yet", Actual: actual}, nil
		}
		if string(baseline) == drawn {
			return nil, nil
		}

		want := strings.Split(string(baseline), "\n")
		got := strings.Split(drawn, "\n")
		line := len(got)
		for i, text := range got {
			if i >= len(want) || text != want[i] {
				line = i
				break
			}
		}
		return &varar.ImageMismatch{Summary: fmt.Sprintf("differs from line %d", line+1), Actual: actual}, nil
	})
}
