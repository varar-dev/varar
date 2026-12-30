package runner

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"

	"github.com/varar-dev/varar/go/core"
)

// Persists run results for the language server (ADR 0014) — the shell half of
// the contract the core builds the payload for. Writes
// <root>/.varar/<oathPath>.json, which the (language-neutral) LSP reads to turn
// a failure into an editor diagnostic.
//
// Lives in the runner so every adapter in this port feeds the same collector
// and cannot drift from the TypeScript reporter this is a port of.

// ResultFilePath is <root>/.varar/<oathPath>.json — the file the LSP watches.
// A run that picked a group (ADR 0020) writes under <root>/.varar/<group>/
// instead, so it never overwrites the full run's result and each level's
// verdict can be read side by side. An empty group is no group.
func ResultFilePath(root, group, oathPath string) string {
	if group == "" {
		return filepath.Join(root, ".varar", filepath.FromSlash(oathPath)+".json")
	}
	return filepath.Join(root, ".varar", group, filepath.FromSlash(oathPath)+".json")
}

// WriteOathResults writes one oath's results: 2-space indent plus a trailing
// newline, matching JSON.stringify(results, null, 2) in the TypeScript port.
// SetEscapeHTML(false) is what keeps <, > and & raw the way JSON.stringify
// leaves them; the struct tags in core/result.go fix the field names and order.
func WriteOathResults(root string, results core.OathResults) (string, error) {
	out := ResultFilePath(root, results.Group, results.OathPath)
	if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
		return "", err
	}
	var buf []byte
	encoded, err := marshalIndentNoEscape(results)
	if err != nil {
		return "", err
	}
	buf = append(encoded, '\n')
	if err := os.WriteFile(out, buf, 0o644); err != nil {
		return "", err
	}
	return out, nil
}

func marshalIndentNoEscape(value any) ([]byte, error) {
	var buf []byte
	writer := &sliceWriter{buf: &buf}
	encoder := json.NewEncoder(writer)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	// Encode appends its own newline; WriteOathResults adds the one we want.
	return buf[:len(buf)-1], nil
}

type sliceWriter struct{ buf *[]byte }

func (w *sliceWriter) Write(p []byte) (int, error) {
	*w.buf = append(*w.buf, p...)
	return len(p), nil
}

// Results accumulates each oath's example results across a run, then writes
// them. `go test` reports test by test and has no end-of-run hook of its own,
// so the adapter flushes once every subtest has run — the first moment an
// oath's examples are all in. Passing oaths are written too: a stale file would
// keep a diagnostic on screen that the run has just cleared.
type Results struct {
	// The group the run picked (ADR 0020), or empty when it ran everything.
	group    string
	order    []string
	sources  map[string]string
	examples map[string][]core.ExampleResult
	// Per oath: the other documents its steps were spliced in from (ADR 0016),
	// as path→source.
	documents map[string]map[string]string
	// The files failures produced (ADR 0023): each mismatched image as the
	// sensor returned it, and a picture of the difference.
	produced []core.FileContent
}

// NewResults is an empty collector for a run that picked no group.
func NewResults() *Results {
	return NewGroupResults("")
}

// NewGroupResults is an empty collector for a run that picked group (ADR
// 0020): every record it writes names the group and goes under
// .varar/<group>/. An empty group is no group.
func NewGroupResults(group string) *Results {
	return &Results{
		group:     group,
		sources:   map[string]string{},
		examples:  map[string][]core.ExampleResult{},
		documents: map[string]map[string]string{},
	}
}

// Record accumulates one example's outcome. referencedSources carries the OTHER
// documents this oath's steps were spliced in from (ADR 0016), as path→source;
// their hashes go in the payload so a consumer can tell a stale failure from a
// live one. Nil in a project that uses no reference blocks.
func (r *Results) Record(oathPath, source string, result core.ExampleResult, referencedSources map[string]string) {
	if _, seen := r.sources[oathPath]; !seen {
		r.order = append(r.order, oathPath)
	}
	r.sources[oathPath] = source
	r.examples[oathPath] = append(r.examples[oathPath], result)
	if len(referencedSources) > 0 {
		if r.documents[oathPath] == nil {
			r.documents[oathPath] = map[string]string{}
		}
		for path, text := range referencedSources {
			r.documents[oathPath][path] = text
		}
	}
}

// Produce keeps the files a failure produced, to be written with the results:
// the run result names them by path, so they are written beside it.
func (r *Results) Produce(files []core.FileContent) {
	r.produced = append(r.produced, files...)
}

// FlushAll writes every oath held, and forgets them. Write errors are ignored
// on purpose: a read-only workspace must not fail a test run whose results are
// otherwise fine — the editor simply shows nothing for it.
func (r *Results) FlushAll(root string) {
	for _, oathPath := range r.order {
		examples := r.examples[oathPath]
		if len(examples) == 0 {
			continue
		}
		var documents []core.ReferencedDocument
		for path, text := range r.documents[oathPath] {
			documents = append(documents, core.ReferencedDocument{Path: path, SourceHash: core.HashSource(text)})
		}
		sort.Slice(documents, func(i, j int) bool { return documents[i].Path < documents[j].Path })
		_, _ = WriteOathResults(root, core.OathResults{
			Version:    core.ResultsVersion,
			Group:      r.group,
			OathPath:   oathPath,
			SourceHash: core.HashSource(r.sources[oathPath]),
			Documents:  documents,
			Examples:   examples,
		})
	}
	for _, file := range r.produced {
		out := filepath.Join(root, filepath.FromSlash(file.Path))
		if err := os.MkdirAll(filepath.Dir(out), 0o755); err == nil {
			_ = os.WriteFile(out, file.Bytes, 0o644)
		}
	}
	r.produced = nil
	r.order = nil
	r.sources = map[string]string{}
	r.examples = map[string][]core.ExampleResult{}
	r.documents = map[string]map[string]string{}
}
