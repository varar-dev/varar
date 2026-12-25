package price_list

import (
	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/varar"
)

// BuildRegistry threads one Steps builder through every oath's register func.
// A new step file needs a line here.
func BuildRegistry() core.Registry {
	s := varar.NewSteps[Ctx]()
	registerDeepThought(s)
	return s.Registry()
}

// Context is the fresh initial state per step file, so oaths never see each
// other's.
func Context(file string) any {
	return Ctx{}
}
