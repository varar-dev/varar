package example

import (
	"errors"

	"github.com/varar-dev/varar/go/varar"
)

func registerReturns(s *varar.Steps[Ctx]) {
	s.Stimulus("pharmacy has {int} boxes of {word} in stock", func(ctx Ctx, count int, item string) (Ctx, error) {
		ctx.Pharmacy.AddStock(item, count)
		ctx.Item = item
		return ctx, nil
	})

	s.Stimulus("orders {int} box", func(ctx Ctx, quantity int) (Ctx, error) {
		ctx.Order = ctx.Pharmacy.PlaceOrder(ctx.Item, quantity)
		return ctx, nil
	})

	s.Stimulus("returns it unopened", func(ctx Ctx) (Ctx, error) {
		ctx.Pharmacy.ReturnOrder(ctx.Order)
		return ctx, nil
	})

	s.Sensor("gets her money back", func(ctx Ctx) error {
		if !ctx.Pharmacy.IsRefunded(ctx.Order) {
			return errors.New("expected a refund")
		}
		return nil
	})

	s.Sensor("pharmacy has {int} boxes left", func(ctx Ctx, expected int) (int, error) {
		return ctx.Pharmacy.StockOf(ctx.Item), nil
	})
}
