package prices

import (
	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/varar"
)

func BuildRegistry() core.Registry {
	builder := varar.NewSteps[State]()
	registerGreeting(builder)
	return builder.Registry()
}
