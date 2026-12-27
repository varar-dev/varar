// Package config is the strict, fail-loud reader for varar.config.json.
//
// Port of @varar/config / var_config / varar-config. The canonical shape is
// { docs: { include, exclude }, steps, snippets, groups, diagnostics }; every key is
// optional and defaults to empty. A missing file yields the empty config;
// malformed JSON, wrong types, or unknown keys fail loudly with the file path.
// Proven by the shared corpus at conformance/config/cases/.
package config

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/varar-dev/varar/go/core"
)

var knownKeys = map[string]bool{"$schema": true, "docs": true, "steps": true, "snippets": true, "groups": true, "diagnostics": true}
var knownDocsKeys = map[string]bool{"include": true, "exclude": true}

// Config is the parsed configuration. All fields default to empty.
type Config struct {
	DocsInclude []string
	DocsExclude []string
	Steps       []string
	Snippets    map[string]string
	Groups      map[string]Selector
	// Diagnostics is the level of each configurable diagnostic the file names.
	// Sparse: a code left out is absent here and has its default level in the
	// planner (core.PlanWithLevels).
	Diagnostics core.DiagnosticLevels
}

// Selector is a group's selector, as declared (ADR 0020). Select is "glob"
// (Include/Exclude, the docs shape), "file" (Path names a selection file) or
// "tag" (Tags). Only the fields of its kind are set.
type Selector struct {
	Select  string
	Include []string
	Exclude []string
	Path    string
	Tags    []string
}

// Default is the empty configuration (all fields empty).
func Default() Config {
	return Config{
		DocsInclude: []string{},
		DocsExclude: []string{},
		Steps:       []string{},
		Snippets:    map[string]string{},
		Groups:      map[string]Selector{},
		Diagnostics: core.DiagnosticLevels{},
	}
}

// ReadConfig reads <root>/varar.config.json. The filesystem edge over
// ParseConfig; a missing file yields the empty config (tools no-op, as in
// every port).
func ReadConfig(root string) (Config, error) {
	path := filepath.Join(root, "varar.config.json")
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return Default(), nil
	}
	text, err := os.ReadFile(path)
	if err != nil {
		return Config{}, fmt.Errorf("%s: %w", path, err)
	}
	return ParseConfig(text, path)
}

// ParseConfig parses varar.config.json TEXT. Pure — no filesystem.
//
// source only labels errors (a path, a URL, "<memory>"); nothing is read from
// it. Splitting this out from ReadConfig is what lets a caller with the text
// already in hand — an editor buffer, an in-memory fixture, the LSP — validate
// it without inventing a file, and mirrors TypeScript's parseConfig / Java's
// Config.parse. Any malformed input → an error beginning with source.
func ParseConfig(text []byte, source string) (Config, error) {
	path := source
	// Declared up front: the assignments below are `=`, not `:=`, so they fill
	// cfg's fields rather than shadowing them in each if-statement's scope.
	var err error
	var top any
	if err := json.Unmarshal(text, &top); err != nil {
		return Config{}, fmt.Errorf("%s: invalid JSON: %w", path, err)
	}
	if _, ok := top.(map[string]any); !ok {
		return Config{}, fmt.Errorf("%s: top level must be an object", path)
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(text, &obj); err != nil {
		return Config{}, fmt.Errorf("%s: invalid JSON: %w", path, err)
	}

	var unknown []string
	for k := range obj {
		if !knownKeys[k] {
			unknown = append(unknown, k)
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		return Config{}, fmt.Errorf("%s: unknown key(s): %s", path, strings.Join(unknown, ", "))
	}

	cfg := Default()

	if docsRaw, ok := obj["docs"]; ok && !isNull(docsRaw) {
		var docsTop any
		if err := json.Unmarshal(docsRaw, &docsTop); err != nil {
			return Config{}, fmt.Errorf("%s: invalid JSON: %w", path, err)
		}
		if _, ok := docsTop.(map[string]any); !ok {
			return Config{}, fmt.Errorf("%s: 'docs' must be an object", path)
		}
		var docsObj map[string]json.RawMessage
		_ = json.Unmarshal(docsRaw, &docsObj)
		var unknownDocs []string
		for k := range docsObj {
			if !knownDocsKeys[k] {
				unknownDocs = append(unknownDocs, k)
			}
		}
		if len(unknownDocs) > 0 {
			sort.Strings(unknownDocs)
			return Config{}, fmt.Errorf("%s: unknown docs key(s): %s", path, strings.Join(unknownDocs, ", "))
		}
		if cfg.DocsInclude, err = stringArray(docsObj["include"], "docs.include", path); err != nil {
			return Config{}, err
		}
		if cfg.DocsExclude, err = stringArray(docsObj["exclude"], "docs.exclude", path); err != nil {
			return Config{}, err
		}
	}

	if cfg.Steps, err = stringArray(obj["steps"], "steps", path); err != nil {
		return Config{}, err
	}
	if cfg.Snippets, err = stringMap(obj["snippets"], path); err != nil {
		return Config{}, err
	}
	if cfg.Groups, err = parseGroups(obj["groups"], path); err != nil {
		return Config{}, err
	}
	if cfg.Diagnostics, err = parseDiagnostics(obj["diagnostics"], path); err != nil {
		return Config{}, err
	}
	return cfg, nil
}

// parseDiagnostics reads `diagnostics`: a configurable diagnostic's code mapped
// to its level. A code that is not configurable, or a level that is not one of
// the three, fails: a typo here would otherwise leave the default in force
// unnoticed.
func parseDiagnostics(raw json.RawMessage, path string) (core.DiagnosticLevels, error) {
	levels := core.DiagnosticLevels{}
	if isNull(raw) {
		return levels, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		return nil, fmt.Errorf("%s: \"diagnostics\" must be an object", path)
	}
	defaults := core.DefaultDiagnosticLevels()
	known := make([]string, 0, len(defaults))
	for code := range defaults {
		known = append(known, code)
	}
	sort.Strings(known)
	codes := make([]string, 0, len(obj))
	for code := range obj {
		codes = append(codes, code)
	}
	sort.Strings(codes)
	for _, code := range codes {
		if _, ok := defaults[code]; !ok {
			return nil, fmt.Errorf("%s: unknown key \"diagnostics.%s\" (known: %s)", path, code, strings.Join(known, ", "))
		}
		var level string
		if err := json.Unmarshal(obj[code], &level); err != nil {
			level = ""
		}
		switch core.DiagnosticLevel(level) {
		case core.LevelOff, core.LevelWarn, core.LevelError:
			levels[code] = core.DiagnosticLevel(level)
		default:
			return nil, fmt.Errorf("%s: \"diagnostics.%s\" must be one of off, warn, error", path, code)
		}
	}
	return levels, nil
}

func isNull(raw json.RawMessage) bool {
	return raw == nil || strings.TrimSpace(string(raw)) == "null"
}

func stringArray(raw json.RawMessage, key, path string) ([]string, error) {
	if isNull(raw) {
		return []string{}, nil
	}
	var out []string
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("%s: '%s' must be an array of strings", path, key)
	}
	if out == nil {
		out = []string{}
	}
	return out, nil
}

func stringMap(raw json.RawMessage, path string) (map[string]string, error) {
	if isNull(raw) {
		return map[string]string{}, nil
	}
	var out map[string]string
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, fmt.Errorf("%s: 'snippets' must be an object of strings", path)
	}
	if out == nil {
		out = map[string]string{}
	}
	return out, nil
}

// nameRe is the spelling a group name and a tag name share (ADR 0020).
var nameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

// selectorKeys lists the keys each selector kind allows.
var selectorKeys = map[string][]string{
	"glob": {"select", "include", "exclude"},
	"file": {"select", "path"},
	"tag":  {"select", "tags"},
}

func parseGroups(raw json.RawMessage, path string) (map[string]Selector, error) {
	groups := map[string]Selector{}
	if isNull(raw) {
		return groups, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil || obj == nil {
		return nil, fmt.Errorf("%s: 'groups' must be an object", path)
	}
	names := make([]string, 0, len(obj))
	for name := range obj {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		where := "groups." + name
		if !nameRe.MatchString(name) {
			return nil, fmt.Errorf("%s: group name %q must be lower-case letters, digits and hyphens, not starting with a hyphen", path, name)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(obj[name], &fields); err != nil || fields == nil {
			return nil, fmt.Errorf("%s: '%s' must be an object", path, where)
		}
		var kind string
		if err := json.Unmarshal(fields["select"], &kind); err != nil || selectorKeys[kind] == nil {
			return nil, fmt.Errorf("%s: '%s.select' must be one of glob, file, tag", path, where)
		}
		known := selectorKeys[kind]
		var unknown []string
		for key := range fields {
			if !contains(known, key) {
				unknown = append(unknown, key)
			}
		}
		if len(unknown) > 0 {
			sort.Strings(unknown)
			return nil, fmt.Errorf("%s: unknown key(s) in '%s': %s (known for %s: %s)", path, where, strings.Join(unknown, ", "), kind, strings.Join(known[1:], ", "))
		}
		var err error
		sel := Selector{Select: kind}
		switch kind {
		case "glob":
			if isNull(fields["include"]) {
				return nil, fmt.Errorf("%s: '%s.include' is required", path, where)
			}
			if sel.Include, err = stringArray(fields["include"], where+".include", path); err != nil {
				return nil, err
			}
			if sel.Exclude, err = stringArray(fields["exclude"], where+".exclude", path); err != nil {
				return nil, err
			}
		case "file":
			if err := json.Unmarshal(fields["path"], &sel.Path); err != nil || sel.Path == "" {
				return nil, fmt.Errorf("%s: '%s.path' must be a non-empty string", path, where)
			}
		case "tag":
			if isNull(fields["tags"]) {
				return nil, fmt.Errorf("%s: '%s.tags' is required", path, where)
			}
			if sel.Tags, err = stringArray(fields["tags"], where+".tags", path); err != nil {
				return nil, err
			}
			for _, tag := range sel.Tags {
				if !nameRe.MatchString(tag) {
					return nil, fmt.Errorf("%s: tag %q in '%s.tags' must be lower-case letters, digits and hyphens, not starting with a hyphen", path, tag, where)
				}
			}
		}
		groups[name] = sel
	}
	return groups, nil
}

func contains(ss []string, s string) bool {
	for _, x := range ss {
		if x == s {
			return true
		}
	}
	return false
}
