package runner

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/varar-dev/varar/go/config"
	"github.com/varar-dev/varar/go/core"
)

// The shell half of ADR 0020: which group this run picked, and its selector
// with everything outside the core already read. The core's SelectExamples
// does the picking. Port of group.ts.

// GroupFromEnv is the group VARAR_GROUP names, read through getenv (os.Getenv
// in a real run), or "" when it is unset or empty — then every example runs.
func GroupFromEnv(getenv func(string) string) string {
	return getenv("VARAR_GROUP")
}

// UnknownGroupMessage is why a run that picked a group the config does not
// declare fails before any example runs — it never falls back to running
// everything, or nothing.
func UnknownGroupMessage(group string, declared []string) string {
	names := append([]string(nil), declared...)
	sort.Strings(names)
	msg := fmt.Sprintf("VARAR_GROUP=%s names no group in varar.config.json", group)
	if len(names) == 0 {
		return msg + " (it declares no groups)"
	}
	return msg + " (declared: " + strings.Join(names, ", ") + ")"
}

// ResolveGroup is the selector of group, resolved against the project at root:
//   - glob: the discovered oaths its globs match, as docs is matched;
//   - file: the selection file's text;
//   - tag: the tags.
//
// oathPaths are the discovered oaths (forward slashes, relative to root): a
// glob never selects an oath docs does not discover. Errors for an undeclared
// group or a missing selection file.
func ResolveGroup(root string, cfg config.Config, group string, oathPaths []string) (core.ResolvedSelector, error) {
	selector, ok := cfg.Groups[group]
	if !ok {
		declared := make([]string, 0, len(cfg.Groups))
		for name := range cfg.Groups {
			declared = append(declared, name)
		}
		return nil, errors.New(UnknownGroupMessage(group, declared))
	}
	switch selector.Select {
	case "glob":
		discovered := map[string]bool{}
		for _, p := range oathPaths {
			discovered[p] = true
		}
		matched := []string{}
		for _, abs := range findFiles(root, selector.Include, selector.Exclude) {
			if rel := relPosix(abs, root); discovered[rel] {
				matched = append(matched, rel)
			}
		}
		return core.GlobSelector{OathPaths: matched}, nil
	case "file":
		text, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(selector.Path)))
		if errors.Is(err, fs.ErrNotExist) {
			return nil, fmt.Errorf("%s: the selection file of group %q does not exist", selector.Path, group)
		}
		if err != nil {
			return nil, err
		}
		return core.FileSelector{Path: selector.Path, Text: string(text)}, nil
	case "tag":
		return core.TagSelector{Tags: selector.Tags}, nil
	}
	return nil, fmt.Errorf("group %q has an unknown selector %q", group, selector.Select)
}
