package gotest_test

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/varar-dev/varar/go/gotest"
)

// ADR 0020 in the adapter: VARAR_GROUP skips the examples outside the group,
// fails the run on an unknown group or a selection that shrinks, and hands
// the group to the state factory.

const groupOath = "# World\n\n<!-- @smoke -->\nI greet \"world\".\n\n# Moon\n\nI greet \"moon\".\n"

func groupProject(t *testing.T, groups string) string {
	t.Helper()
	root := t.TempDir()
	config := `{"docs":{"include":["*.md"]},"groups":` + groups + `}`
	os.WriteFile(filepath.Join(root, "varar.config.json"), []byte(config), 0o644)
	os.WriteFile(filepath.Join(root, "oath.md"), []byte(groupOath), 0o644)
	return root
}

func skipped(cases []gotest.Case) map[string]bool {
	out := map[string]bool{}
	for _, c := range cases {
		if c.ExampleName != "" {
			out[c.Name] = c.Skipped
		}
	}
	return out
}

func TestAGroupSkipsTheExamplesOutsideIt(t *testing.T) {
	root := groupProject(t, `{"smoke":{"select":"tag","tags":["smoke"]}}`)
	cases, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "smoke", io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	got := skipped(cases)
	if len(got) != 2 || got["oath.md::World"] || !got["oath.md::Moon"] {
		t.Errorf("skipped %v", got)
	}
}

func TestNoGroupSkipsNothing(t *testing.T) {
	root := groupProject(t, `{"smoke":{"select":"tag","tags":["smoke"]}}`)
	cases, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "", io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	for name, skip := range skipped(cases) {
		if skip {
			t.Errorf("%s skipped without a group", name)
		}
	}
}

func TestAnUnknownGroupFailsTheRun(t *testing.T) {
	root := groupProject(t, `{"smoke":{"select":"tag","tags":["smoke"]}}`)
	_, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "nope", io.Discard)
	want := "VARAR_GROUP=nope names no group in varar.config.json (declared: smoke)"
	if err == nil || err.Error() != want {
		t.Errorf("err %v", err)
	}
}

func TestAMissingSelectionFileFailsTheRun(t *testing.T) {
	root := groupProject(t, `{"picked":{"select":"file","path":"picked.select"}}`)
	_, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "picked", io.Discard)
	if err == nil || !strings.Contains(err.Error(), `picked.select: the selection file of group "picked" does not exist`) {
		t.Errorf("err %v", err)
	}
}

func TestASelectionFileLineThatSelectsNothingFailsTheRun(t *testing.T) {
	root := groupProject(t, `{"picked":{"select":"file","path":"picked.select"}}`)
	os.WriteFile(filepath.Join(root, "picked.select"), []byte("oath.md\nmissing.md\n"), 0o644)
	_, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "picked", io.Discard)
	if err == nil || err.Error() != "picked.select:2: no example is in missing.md" {
		t.Errorf("err %v", err)
	}
}

func TestAGlobGroupSelectsTheOathsItMatches(t *testing.T) {
	root := groupProject(t, `{"other":{"select":"glob","include":["other.md"],"exclude":[]}}`)
	os.WriteFile(filepath.Join(root, "other.md"), []byte("I greet \"sun\".\n"), 0o644)
	cases, err := gotest.CollectGroupTo(root, withStep, nullContext, false, "other", io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	got := skipped(cases)
	if skip, ok := got["other.md::I greet \"sun\""]; !ok || skip || !got["oath.md::World"] || !got["oath.md::Moon"] {
		t.Errorf("skipped %v", got)
	}
}
