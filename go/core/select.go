package core

import (
	"fmt"
	"strings"
)

// Selectors (ADR 0020): what a group is made of. Each is a pure function from
// the project's planned examples to a subset of them. The shell does the
// reading — the config, the selection file's text, the oath paths a glob
// matches, VARAR_GROUP — and passes the results in. Port of select.ts.

// SelectableExample is an example as a selector sees it: the oath it is in
// (project-relative, forward slashes — the same spelling varar.lock uses), its
// key, its tags.
type SelectableExample struct {
	OathPath string
	Key      string
	Tags     []string
}

// Selectable is anything a selector can pick: it says what it is as a
// SelectableExample. SelectableExample is one itself.
type Selectable interface {
	Selectable() SelectableExample
}

// Selectable returns the example itself.
func (e SelectableExample) Selectable() SelectableExample { return e }

// ResolvedSelector is a selector with everything outside the core already
// read: GlobSelector, FileSelector or TagSelector.
type ResolvedSelector interface {
	isResolvedSelector()
}

// GlobSelector holds the oath paths its include/exclude globs matched,
// resolved the way docs is resolved. It selects every example in them.
type GlobSelector struct {
	OathPaths []string
}

// FileSelector holds a selection file's path (for messages) and its text.
type FileSelector struct {
	Path string
	Text string
}

// TagSelector holds tag names, any one of which selects an example.
type TagSelector struct {
	Tags []string
}

func (GlobSelector) isResolvedSelector() {}
func (FileSelector) isResolvedSelector() {}
func (TagSelector) isResolvedSelector()  {}

// SelectionError is a selection file line that selects nothing (ADR 0020 §3):
// the selection must never shrink quietly, so the group fails instead. One
// error carries every such line, one per message line, in file order.
type SelectionError struct {
	Message string
}

func (e *SelectionError) Error() string { return e.Message }

// SelectExamples returns the examples a selector picks, in the order given.
// Only a FileSelector can fail, with a *SelectionError.
func SelectExamples[E Selectable](selector ResolvedSelector, examples []E) ([]E, error) {
	switch s := selector.(type) {
	case GlobSelector:
		paths := setOf(s.OathPaths)
		return filterExamples(examples, func(ex SelectableExample) bool { return paths[ex.OathPath] }), nil
	case TagSelector:
		tags := setOf(s.Tags)
		return filterExamples(examples, func(ex SelectableExample) bool {
			for _, t := range ex.Tags {
				if tags[t] {
					return true
				}
			}
			return false
		}), nil
	case FileSelector:
		return selectByFile(s.Path, s.Text, examples)
	default:
		return nil, fmt.Errorf("unknown selector %T", selector)
	}
}

// selectByFile: a selection file has the lines of varar.lock (ADR 0017),
// without its header: path<TAB>key selects that example, a path alone the
// whole oath. Blank lines and # lines are ignored; order and duplicates don't
// matter.
func selectByFile[E Selectable](file, text string, examples []E) ([]E, error) {
	wholeOaths := map[string]bool{}
	keys := map[string]bool{}
	var errs []string
	for i, raw := range strings.Split(text, "\n") {
		line := strings.TrimSuffix(raw, "\r")
		if strings.TrimSpace(line) == "" || strings.HasPrefix(line, "#") {
			continue
		}
		where := fmt.Sprintf("%s:%d", file, i+1)
		path, key, hasKey := strings.Cut(line, "\t")
		if !hasKey {
			if !anyExample(examples, func(ex SelectableExample) bool { return ex.OathPath == line }) {
				errs = append(errs, fmt.Sprintf("%s: no example is in %s", where, line))
			}
			wholeOaths[line] = true
			continue
		}
		if !anyExample(examples, func(ex SelectableExample) bool { return ex.OathPath == path && ex.Key == key }) {
			errs = append(errs, fmt.Sprintf("%s: no example in %s has the key \"%s\"", where, path, key))
		}
		keys[path+"\t"+key] = true
	}
	if len(errs) > 0 {
		return nil, &SelectionError{Message: strings.Join(errs, "\n")}
	}
	return filterExamples(examples, func(ex SelectableExample) bool {
		return wholeOaths[ex.OathPath] || keys[ex.OathPath+"\t"+ex.Key]
	}), nil
}

func setOf(ss []string) map[string]bool {
	set := make(map[string]bool, len(ss))
	for _, s := range ss {
		set[s] = true
	}
	return set
}

func filterExamples[E Selectable](examples []E, keep func(SelectableExample) bool) []E {
	out := []E{}
	for _, ex := range examples {
		if keep(ex.Selectable()) {
			out = append(out, ex)
		}
	}
	return out
}

func anyExample[E Selectable](examples []E, pred func(SelectableExample) bool) bool {
	for _, ex := range examples {
		if pred(ex.Selectable()) {
			return true
		}
	}
	return false
}
