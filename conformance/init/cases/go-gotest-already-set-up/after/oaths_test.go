package prices_test

import (
	"testing"

	prices "example.com/acme/prices"
	"github.com/varar-dev/varar/go/gotest"
)

func TestVarar(t *testing.T) {
	gotest.Run(t, ".", prices.BuildRegistry, prices.Context)
}
