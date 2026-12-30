// Go sibling of shapes.steps.ts (bundle 37-image-comparison).
//
// An image block is the last slot of the step before it (ADR 0023). The
// comparators here decode nothing and open nothing: a "drawing" is a word, and
// it is the right one when it is the image's alt text.
package fixture

import (
	"fmt"

	"github.com/varar-dev/varar/go/varar"
)

var corners = map[string]int{"circle": 0, "triangle": 3, "square": 4}

func drawing(shape string) varar.Value {
	return varar.MapValue(map[string]varar.Value{"shape": varar.StrValue(shape)})
}

func shapeOf(state varar.Value) string {
	shape, _ := state.Map["shape"].AsString()
	return shape
}

func Register(s *varar.Steps[varar.Value]) {
	s.Stimulus("I draw a {emph}", func(state varar.Value, shape string) (varar.Value, error) {
		return drawing(shape), nil
	})

	// The image block is the handler's last argument.
	s.Stimulus("I trace this:", func(state varar.Value, image varar.Image) (varar.Value, error) {
		return drawing(image.Alt), nil
	})

	// One slot, the image: the return IS the drawing.
	s.Sensor("It looks like this:", func(state varar.Value, image varar.Image) (string, error) {
		return shapeOf(state), nil
	})
	s.Sensor("As a bitmap it looks like this:", func(state varar.Value, image varar.Image) (string, error) {
		return shapeOf(state), nil
	})
	s.Sensor("As a photo it looks like this:", func(state varar.Value, image varar.Image) (string, error) {
		return shapeOf(state), nil
	})

	// Two slots: the parameter, then the image.
	s.Sensor("It has {int} corners and looks like this:", func(state varar.Value, n int, image varar.Image) (int, string, error) {
		return corners[shapeOf(state)], shapeOf(state), nil
	})

	// A slot with nothing returned for it.
	s.Sensor("I forget what it looks like:", func(state varar.Value, args []varar.Value) (*varar.Value, error) {
		return nil, nil
	})

	// No picture of the difference.
	s.Comparator("image/svg+xml", func(expected varar.Image, drawn any) (*varar.ImageMismatch, error) {
		if drawn == expected.Alt {
			return nil, nil
		}
		return &varar.ImageMismatch{
			Summary: fmt.Sprintf("a %v, not a %s", drawn, expected.Alt),
			Actual:  varar.ImageContent{MediaType: "image/svg+xml", Bytes: []byte(fmt.Sprint(drawn))},
		}, nil
	})

	// With a picture of the difference.
	s.Comparator("image/png", func(expected varar.Image, drawn any) (*varar.ImageMismatch, error) {
		if drawn == expected.Alt {
			return nil, nil
		}
		return &varar.ImageMismatch{
			Summary: fmt.Sprintf("a %v, not a %s", drawn, expected.Alt),
			Actual:  varar.ImageContent{MediaType: "image/png", Bytes: []byte(fmt.Sprint(drawn))},
			Difference: &varar.ImageContent{
				MediaType: "image/png",
				Bytes:     []byte(fmt.Sprintf("%s / %v", expected.Alt, drawn)),
			},
		}, nil
	})
}

func State() varar.Value {
	return drawing("")
}
