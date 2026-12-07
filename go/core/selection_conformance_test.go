package core

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// conformance/selection: the pure selectors of ADR 0020, shared by every port.
// Port of selection-conformance.test.ts.

type selectionCase struct {
	Examples []SelectableExample `json:"examples"`
	Selector struct {
		Select    string   `json:"select"`
		OathPaths []string `json:"oathPaths"`
		Path      string   `json:"path"`
		Text      string   `json:"text"`
		Tags      []string `json:"tags"`
	} `json:"selector"`
	Selected *[]string `json:"selected"`
	Error    *string   `json:"error"`
}

func TestSelectionConformance(t *testing.T) {
	dir := filepath.Join("..", "..", "conformance", "selection", "cases")
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read cases: %v", err)
	}
	var names []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".json") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	if len(names) == 0 {
		t.Fatal("no selection cases")
	}
	for _, name := range names {
		t.Run(name, func(t *testing.T) {
			raw, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			var c selectionCase
			if err := json.Unmarshal(raw, &c); err != nil {
				t.Fatalf("parse case: %v", err)
			}
			var selector ResolvedSelector
			switch c.Selector.Select {
			case "glob":
				selector = GlobSelector{OathPaths: c.Selector.OathPaths}
			case "file":
				selector = FileSelector{Path: c.Selector.Path, Text: c.Selector.Text}
			case "tag":
				selector = TagSelector{Tags: c.Selector.Tags}
			default:
				t.Fatalf("unknown selector %q", c.Selector.Select)
			}
			picked, err := SelectExamples(selector, c.Examples)
			if c.Error == nil {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				got := []string{}
				for _, ex := range picked {
					got = append(got, ex.OathPath+"\t"+ex.Key)
				}
				if c.Selected == nil || !reflect.DeepEqual(got, *c.Selected) {
					t.Errorf("selected = %q, want %v", got, c.Selected)
				}
				return
			}
			var selErr *SelectionError
			if !errors.As(err, &selErr) {
				t.Fatalf("expected a *SelectionError, got %v", err)
			}
			if selErr.Message != *c.Error {
				t.Errorf("error = %q, want %q", selErr.Message, *c.Error)
			}
		})
	}
}
