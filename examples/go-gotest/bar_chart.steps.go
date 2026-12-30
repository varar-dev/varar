package example

import "github.com/varar-dev/varar/go/varar"

func registerBarChart(s *varar.Steps[Ctx]) {
	s.Stimulus("Sales were {int}, {int} and {int}", func(ctx Ctx, a, b, c int) (Ctx, error) {
		ctx.Sales = []int{a, b, c}
		return ctx, nil
	})

	// The image after the sentence is this sensor's one slot: it returns the
	// chart it drew, and the comparator registered for SVG decides whether it
	// is the one in the oath.
	s.Sensor("The chart looks like this:", func(ctx Ctx, image varar.Image) (string, error) {
		return BarChart(ctx.Sales), nil
	})
}
