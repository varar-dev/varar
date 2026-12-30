package core

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"testing"
)

// The registry conformance corpus at conformance/registry/cases/*.json: what
// building a registry from a project's declarations says when they are wrong,
// word for word (see conformance/registry/README.md). Each case is built with
// the pure BuildRegistry — parameter types (identity parse) then steps (no-op
// handler) — and must succeed when `error` is null, or fail with exactly that
// message.

type registryCase struct {
	ParameterTypes []struct {
		Name       string `json:"name"`
		Regexp     string `json:"regexp"`
		SourceFile string `json:"sourceFile"`
		SourceLine int    `json:"sourceLine"`
	} `json:"parameterTypes"`
	Steps []struct {
		Kind       string `json:"kind"`
		Expression string `json:"expression"`
		SourceFile string `json:"sourceFile"`
		SourceLine int    `json:"sourceLine"`
	} `json:"steps"`
	// Absent in the cases that are not about comparators (ADR 0023).
	Comparators []struct {
		MediaType  string `json:"mediaType"`
		SourceFile string `json:"sourceFile"`
		SourceLine int    `json:"sourceLine"`
	} `json:"comparators"`
	Error *string `json:"error"`
}

func TestRegistryConformance(t *testing.T) {
	paths, err := filepath.Glob(filepath.Join("..", "..", "conformance", "registry", "cases", "*.json"))
	if err != nil {
		t.Fatalf("glob cases: %v", err)
	}
	if len(paths) == 0 {
		t.Fatal("no registry conformance cases found — the corpus must not be empty")
	}
	sort.Strings(paths)

	for _, path := range paths {
		t.Run(filepath.Base(path), func(t *testing.T) {
			bytes, err := os.ReadFile(path)
			if err != nil {
				t.Fatalf("read case: %v", err)
			}
			var c registryCase
			if err := json.Unmarshal(bytes, &c); err != nil {
				t.Fatalf("case is not valid JSON: %v", err)
			}

			parameterTypes := make([]ParameterTypeDefinition, len(c.ParameterTypes))
			for i, pt := range c.ParameterTypes {
				parameterTypes[i] = ParameterTypeDefinition{
					Name:       pt.Name,
					Regexp:     pt.Regexp,
					Parse:      func(groups []string) Value { return StrValue(groups[0]) },
					SourceFile: pt.SourceFile,
					SourceLine: pt.SourceLine,
				}
			}
			steps := make([]StepDefinition, len(c.Steps))
			for i, step := range c.Steps {
				var kind StepKind
				switch step.Kind {
				case "stimulus":
					kind = Stimulus
				case "sensor":
					kind = Sensor
				default:
					t.Fatalf("unknown step kind %q", step.Kind)
				}
				steps[i] = StepDefinition{
					Expression: step.Expression,
					SourceFile: step.SourceFile,
					SourceLine: step.SourceLine,
					Handler:    NoopHandler(),
					Kind:       &kind,
				}
			}

			comparators := make([]ComparatorRegistration, len(c.Comparators))
			for i, comparator := range c.Comparators {
				comparators[i] = ComparatorRegistration{
					MediaType:  comparator.MediaType,
					Compare:    func(ImageReference, any) (*ImageMismatch, error) { return nil, nil },
					SourceFile: comparator.SourceFile,
					SourceLine: comparator.SourceLine,
				}
			}

			_, err = BuildRegistry(parameterTypes, steps, comparators)
			switch {
			case c.Error == nil && err != nil:
				t.Errorf("expected the build to succeed, got: %v", err)
			case c.Error != nil && err == nil:
				t.Errorf("expected the build to fail with %q, but it succeeded", *c.Error)
			case c.Error != nil && err.Error() != *c.Error:
				t.Errorf("error message mismatch\n got: %s\nwant: %s", err.Error(), *c.Error)
			}
		})
	}
}
