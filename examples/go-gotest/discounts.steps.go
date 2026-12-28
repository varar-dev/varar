package example

import "github.com/varar-dev/varar/go/varar"

func registerDiscounts(s *varar.Steps[Ctx]) {
	s.Stimulus("orders with {word}", func(ctx Ctx, code string) (Ctx, error) {
		ctx.Code = code
		ctx.Outcome = ctx.Store.Order(code)
		return ctx, nil
	})

	s.Stimulus("cancels the order", func(ctx Ctx) (Ctx, error) {
		ctx.Store.Cancel(ctx.Code)
		return ctx, nil
	})

	s.Sensor("the code is {word}.", func(ctx Ctx, expected string) (string, error) {
		return ctx.Outcome, nil
	})
}
