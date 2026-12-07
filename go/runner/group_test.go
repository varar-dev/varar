package runner

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/varar-dev/varar/go/config"
	"github.com/varar-dev/varar/go/core"
)

func TestGroupFromEnvIsEmptyWhenUnsetOrEmpty(t *testing.T) {
	env := map[string]string{}
	getenv := func(k string) string { return env[k] }
	if g := GroupFromEnv(getenv); g != "" {
		t.Errorf("unset: %q", g)
	}
	env["VARAR_GROUP"] = "browser"
	if g := GroupFromEnv(getenv); g != "browser" {
		t.Errorf("set: %q", g)
	}
}

func TestUnknownGroupMessageNamesTheGroupAndTheDeclaredOnes(t *testing.T) {
	if got := UnknownGroupMessage("nope", []string{"smoke", "browser"}); got !=
		"VARAR_GROUP=nope names no group in varar.config.json (declared: browser, smoke)" {
		t.Errorf("got %q", got)
	}
	if got := UnknownGroupMessage("nope", nil); got !=
		"VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)" {
		t.Errorf("got %q", got)
	}
}

func groupConfig() config.Config {
	cfg := config.Default()
	cfg.Groups = map[string]config.Selector{
		"glob": {Select: "glob", Include: []string{"varar/**/*.md"}, Exclude: []string{"varar/slow.md"}},
		"file": {Select: "file", Path: "varar/picked.select"},
		"tag":  {Select: "tag", Tags: []string{"smoke"}},
	}
	return cfg
}

func TestResolveGroup(t *testing.T) {
	root := t.TempDir()
	os.MkdirAll(filepath.Join(root, "varar"), 0o755)
	for _, name := range []string{"fast.md", "slow.md", "undiscovered.md"} {
		os.WriteFile(filepath.Join(root, "varar", name), []byte("x"), 0o644)
	}
	discovered := []string{"varar/fast.md", "varar/slow.md"}
	cfg := groupConfig()

	glob, err := ResolveGroup(root, cfg, "glob", discovered)
	if err != nil || !reflect.DeepEqual(glob, core.GlobSelector{OathPaths: []string{"varar/fast.md"}}) {
		t.Errorf("glob: %#v %v", glob, err)
	}
	tag, err := ResolveGroup(root, cfg, "tag", discovered)
	if err != nil || !reflect.DeepEqual(tag, core.TagSelector{Tags: []string{"smoke"}}) {
		t.Errorf("tag: %#v %v", tag, err)
	}
	if _, err := ResolveGroup(root, cfg, "file", discovered); err == nil ||
		err.Error() != `varar/picked.select: the selection file of group "file" does not exist` {
		t.Errorf("missing file: %v", err)
	}
	os.WriteFile(filepath.Join(root, "varar", "picked.select"), []byte("varar/fast.md\n"), 0o644)
	file, err := ResolveGroup(root, cfg, "file", discovered)
	if err != nil || !reflect.DeepEqual(file, core.FileSelector{Path: "varar/picked.select", Text: "varar/fast.md\n"}) {
		t.Errorf("file: %#v %v", file, err)
	}
	if _, err := ResolveGroup(root, cfg, "nope", discovered); err == nil ||
		err.Error() != "VARAR_GROUP=nope names no group in varar.config.json (declared: file, glob, tag)" {
		t.Errorf("unknown: %v", err)
	}
}

func TestAGroupRunWritesUnderItsOwnDirectory(t *testing.T) {
	root := t.TempDir()
	results := NewGroupResults("smoke")
	results.Record("varar/a.md", "source", core.ExampleResult{Name: "a", Status: core.StatusSkipped, Lines: []int{1}}, nil)
	results.FlushAll(root)
	written, err := os.ReadFile(filepath.Join(root, ".varar", "smoke", "varar", "a.md.json"))
	if err != nil {
		t.Fatal(err)
	}
	got, _ := core.ParseJSONValue(string(written))
	want, _ := core.ParseJSONValue(`{"version":3,"group":"smoke","oathPath":"varar/a.md","sourceHash":"` +
		core.HashSource("source") + `","examples":[{"name":"a","status":"skipped","lines":[1]}]}`)
	if !core.ValueEqual(got, want) {
		t.Errorf("written %s", written)
	}
	if _, err := os.Stat(filepath.Join(root, ".varar", "varar", "a.md.json")); err == nil {
		t.Error("a group run overwrote the full run's result")
	}
}
