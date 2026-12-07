package gotest

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/runner"
	"github.com/varar-dev/varar/go/varar"
)

// ADR 0021 in the adapter: a release error fails a passing example, rides
// beside a failed example's own failure (reported first), and is written to the
// run result as releaseFailures.

type jammed struct{ name string }

func (j jammed) Close() error { return errors.New(j.name + " jammed") }

func releaseRegistry() core.Registry {
	s := varar.NewSteps[string]()
	s.Stimulus("I pass", func(state string) (string, error) { return state, nil })
	s.Stimulus("I fail", func(state string) (string, error) { return state, errors.New("it broke") })
	return s.Registry()
}

func jammingFactory(file string, run *varar.RunContext) (any, error) {
	run.Use(jammed{"door"})
	return "house", nil
}

func runReleaseCases(t *testing.T, oath string) ([][]string, core.OathResults) {
	t.Helper()
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "varar.config.json"), []byte(`{"docs":{"include":["*.md"]}}`), 0o644)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte(oath), 0o644)
	cases, err := Collect(root, releaseRegistry, jammingFactory, false)
	if err != nil {
		t.Fatal(err)
	}
	results := runner.NewResults()
	var reported [][]string
	for _, c := range cases {
		if c.run != nil {
			reported = append(reported, runExample(c, results))
		}
	}
	results.FlushAll(root)
	written, err := os.ReadFile(runner.ResultFilePath(root, "", "oath.md"))
	if err != nil {
		t.Fatal(err)
	}
	var parsed core.OathResults
	if err := json.Unmarshal(written, &parsed); err != nil {
		t.Fatal(err)
	}
	return reported, parsed
}

func TestAReleaseErrorFailsAPassingExample(t *testing.T) {
	reported, results := runReleaseCases(t, "# A\n\nI pass.\n")
	if !reflect.DeepEqual(reported, [][]string{{"releasing the example's state failed: door jammed"}}) {
		t.Errorf("reported %q", reported)
	}
	example := results.Examples[0]
	if results.Version != 3 || example.Status != core.StatusFailed || example.Failure != nil {
		t.Fatalf("result %+v", results)
	}
	if len(example.ReleaseFailures) != 1 || example.ReleaseFailures[0].Line != 3 || example.ReleaseFailures[0].Message != "door jammed" {
		t.Errorf("release failures %+v", example.ReleaseFailures)
	}
}

func TestAReleaseErrorIsReportedBesideTheExamplesOwnFailure(t *testing.T) {
	reported, results := runReleaseCases(t, "# A\n\nI pass. I fail.\n")
	if !reflect.DeepEqual(reported, [][]string{{"it broke", "releasing the example's state failed: door jammed"}}) {
		t.Errorf("reported %q", reported)
	}
	example := results.Examples[0]
	if example.Failure == nil || example.Failure.Message != "it broke" {
		t.Fatalf("failure %+v", example.Failure)
	}
	if len(example.ReleaseFailures) != 1 || example.ReleaseFailures[0].Message != "door jammed" {
		t.Errorf("release failures %+v", example.ReleaseFailures)
	}
}
