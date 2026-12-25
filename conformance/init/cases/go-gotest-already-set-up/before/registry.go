package prices

import (
	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/varar"
)

func BuildRegistry() core.Registry {
	s := varar.NewSteps[Ctx]()
	registerDeepThought(s)
	registerGreeting(s)
	return s.Registry()
}

func Context(file string) any {
	return Ctx{}
}
