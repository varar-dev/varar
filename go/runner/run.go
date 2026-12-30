package runner

import (
	"fmt"
	"path/filepath"

	"github.com/varar-dev/varar/go/core"
)

// PlanOath plans one oath. workspace carries every other oath in the project
// plus the sections a reference block consumes (ADR 0016); it is required
// because an adapter that omitted it would run consumed sections as standalone
// examples, which is green and wrong. Every configurable diagnostic has its
// default level; a real run uses PlanOathWithLevels.
func PlanOath(name, source string, registry core.Registry, workspace core.OathWorkspace) core.ExecutionPlan {
	return PlanOathWithLevels(name, source, registry, workspace, nil)
}

// PlanOathWithLevels is PlanOath with the level of each configurable
// diagnostic — the loaded config's Diagnostics. A code left out has its
// default level.
func PlanOathWithLevels(name, source string, registry core.Registry, workspace core.OathWorkspace, levels core.DiagnosticLevels) core.ExecutionPlan {
	return core.PlanWithLevels(core.Parse(name, source), registry, workspace, levels)
}

// ExampleNames is the per-example display names: each example's planned name
// (ADR 0017 — a flat reporter shows the name alone). Names are unique within an
// oath except for header-bound rows, which can repeat across tables; those are
// de-duplicated with a [n] suffix so every subtest stays addressable.
func ExampleNames(plan core.ExecutionPlan) []string {
	seen := map[string]int{}
	names := make([]string, len(plan.Examples))
	for i, ex := range plan.Examples {
		base := ex.Name
		idx := seen[base]
		seen[base] = idx + 1
		if idx == 0 {
			names[i] = base
		} else {
			names[i] = fmt.Sprintf("%s[%d]", base, idx)
		}
	}
	return names
}

// RunExample runs a single example by index. contextFactory maps a step file to
// its fresh initial state. Returns nil on pass, the failure on fail.
func RunExample(plan core.ExecutionPlan, contextFactory func(file string) any, index int) *core.StepFailure {
	ports := core.ExecutePorts{
		Reporter:      func(core.Diagnostic) {},
		CreateContext: contextFactory,
	}
	return core.CollectExamples(plan, ports)[index].Run()
}

// RunExampleWithStates runs a single example by index, creating and releasing
// its step-file states through states (core.ExecutePorts.States, ADR 0021).
// Returns nil on pass, the failure on fail — also when only a release failed.
//
// root is the project's directory, the one varar.config.json is in: an image
// block's file (ADR 0023) is resolved against it, so the project's comparator
// gets a path it can open.
func RunExampleWithStates(plan core.ExecutionPlan, states func() core.ExampleStates, index int, root string) *core.StepFailure {
	ports := core.ExecutePorts{
		Reporter:     func(core.Diagnostic) {},
		States:       states,
		ResolveImage: func(path string) string { return filepath.Join(root, filepath.FromSlash(path)) },
	}
	return core.CollectExamples(plan, ports)[index].Run()
}
