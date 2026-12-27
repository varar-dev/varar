package config

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/varar-dev/varar/go/core"
)

// ReadConfig is the filesystem edge over ParseConfig (issue #11). These
// pin the pure half directly: a caller holding the text — an editor buffer, the
// LSP, an in-memory fixture — must be able to validate it without inventing a
// file. Byte-for-byte behaviour of both is gated by conformance_test.go.

func TestParseReadsEveryKeyWithoutTouchingTheFilesystem(t *testing.T) {
	cfg, err := ParseConfig([]byte(`{"docs": {"include": ["a/**/*.md"], "exclude": ["a/wip/**"]},
		"steps": ["*.steps.go"], "snippets": {"go": "G"}}`), "<memory>")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(cfg.DocsInclude, []string{"a/**/*.md"}) {
		t.Errorf("DocsInclude = %v", cfg.DocsInclude)
	}
	if !reflect.DeepEqual(cfg.DocsExclude, []string{"a/wip/**"}) {
		t.Errorf("DocsExclude = %v", cfg.DocsExclude)
	}
	if !reflect.DeepEqual(cfg.Steps, []string{"*.steps.go"}) {
		t.Errorf("Steps = %v", cfg.Steps)
	}
	if cfg.Snippets["go"] != "G" {
		t.Errorf("Snippets = %v", cfg.Snippets)
	}
}

func TestParseLabelsErrorsWithTheGivenSource(t *testing.T) {
	_, err := ParseConfig([]byte("{oops"), "buffer://untitled")
	if err == nil || !strings.HasPrefix(err.Error(), "buffer://untitled:") {
		t.Errorf("unexpected error: %v", err)
	}
}

func TestReadReturnsTheEmptyConfigWhenThereIsNoFile(t *testing.T) {
	cfg, err := ReadConfig(t.TempDir())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !reflect.DeepEqual(cfg, Default()) {
		t.Errorf("got %v, want %v", cfg, Default())
	}
}

func TestReadDelegatesToParseAndLabelsErrorsWithThePath(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "varar.config.json"), []byte("{oops"), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err := ReadConfig(root)
	if err == nil || !strings.Contains(err.Error(), "varar.config.json") {
		t.Errorf("unexpected error: %v", err)
	}
}

func TestDiagnosticsALevelPerConfigurableCodeAnUnknownCodeOrLevelFails(t *testing.T) {
	read := func(diagnostics string) (core.DiagnosticLevels, error) {
		cfg, err := ParseConfig([]byte(`{ "diagnostics": `+diagnostics+` }`), "varar.config.json")
		return cfg.Diagnostics, err
	}
	for text, want := range map[string]core.DiagnosticLevels{
		`{ "example-without-sensor": "error" }`: {"example-without-sensor": core.LevelError},
		`{ "example-without-sensor": "off" }`:   {"example-without-sensor": core.LevelOff},
		// Sparse: a code the file does not name is not filled in.
		`{}`:   {},
		`null`: {},
	} {
		got, err := read(text)
		if err != nil {
			t.Errorf("%s: unexpected error: %v", text, err)
		} else if !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %v, want %v", text, got, want)
		}
	}
	for text, want := range map[string]string{
		`{ "example-without-sensors": "error" }`: `varar.config.json: unknown key "diagnostics.example-without-sensors" (known: example-without-sensor)`,
		`{ "example-without-sensor": "strict" }`: `varar.config.json: "diagnostics.example-without-sensor" must be one of off, warn, error`,
		`{ "example-without-sensor": true }`:     `varar.config.json: "diagnostics.example-without-sensor" must be one of off, warn, error`,
		`["example-without-sensor"]`:             `varar.config.json: "diagnostics" must be an object`,
	} {
		if _, err := read(text); err == nil || err.Error() != want {
			t.Errorf("%s: got error %v, want %q", text, err, want)
		}
	}
	// No `diagnostics` key at all is the empty map too.
	cfg, err := ParseConfig([]byte(`{}`), "varar.config.json")
	if err != nil || len(cfg.Diagnostics) != 0 || cfg.Diagnostics == nil {
		t.Errorf("absent: got %v, %v", cfg.Diagnostics, err)
	}
}
