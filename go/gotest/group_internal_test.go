package gotest

import (
	"io"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/varar-dev/varar/go/varar"
)

// The state factory receives the group the run picked (ADR 0020), so one
// switch drives both which examples run and which driver the state is built
// from.
func TestTheStateFactoryReceivesTheGroup(t *testing.T) {
	root := t.TempDir()
	os.WriteFile(filepath.Join(root, "varar.config.json"),
		[]byte(`{"docs":{"include":["*.md"]},"groups":{"smoke":{"select":"tag","tags":["smoke"]}}}`), 0o644)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte("# Pass\n\n<!-- @smoke -->\nI pass.\n\n# Fail\n\nI fail.\n"), 0o644)
	var seen []string
	factory := func(file string, run *varar.RunContext) (any, error) {
		seen = append(seen, run.Group())
		return "", nil
	}
	cases, err := CollectGroupTo(root, releaseRegistry, factory, false, "smoke", io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	var ran []string
	for _, c := range cases {
		if c.run != nil && !c.Skipped {
			ran = append(ran, c.ExampleName)
			if failure := c.run(); failure != nil {
				t.Fatalf("failed: %v", failure)
			}
		}
	}
	if !reflect.DeepEqual(ran, []string{"Pass"}) {
		t.Errorf("ran %q", ran)
	}
	if !reflect.DeepEqual(seen, []string{"smoke"}) {
		t.Errorf("seen %q", seen)
	}
}
