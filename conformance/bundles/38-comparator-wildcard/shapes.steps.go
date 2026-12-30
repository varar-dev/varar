// Go sibling of shapes.steps.ts (bundle 38-comparator-wildcard).
package fixture

import "github.com/varar-dev/varar/go/varar"

func Register(s *varar.Steps[varar.Value]) {
	s.Sensor("It looks like this:", func(state varar.Value, image varar.Image) (string, error) {
		return "square", nil
	})

	// Registered first, and still not the one a PNG gets.
	s.Comparator("image/*", func(expected varar.Image, drawn any) (*varar.ImageMismatch, error) {
		return &varar.ImageMismatch{
			Summary: "compared by image/*",
			Actual:  varar.ImageContent{MediaType: "image/gif", Bytes: []byte("square")},
		}, nil
	})

	s.Comparator("image/png", func(expected varar.Image, drawn any) (*varar.ImageMismatch, error) {
		return &varar.ImageMismatch{
			Summary: "compared by image/png",
			Actual:  varar.ImageContent{MediaType: "image/png", Bytes: []byte("square")},
		}, nil
	})
}

func State() varar.Value {
	return varar.NullValue
}
