// Package gotest is the `go test` adapter (ADR 0011).
//
// Run turns every Markdown example matched by varar.config.json into one Go
// subtest (t.Run), reported/filtered/listed by `go test` like a native subtest,
// with failures rendered anchored to the .md source. Drift is reconciled on the
// main goroutine: a clean run rewrites varar.lock; VARAR_UPDATE=1 accepts
// drift instead of failing.
//
// Usage from a consumer's oaths_test.go:
//
//	func TestOaths(t *testing.T) {
//	    gotest.Run(t, ".", mysteps.BuildRegistry, mysteps.Context)
//	}
package gotest

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/varar-dev/varar/go/config"
	"github.com/varar-dev/varar/go/core"
	"github.com/varar-dev/varar/go/runner"
	"github.com/varar-dev/varar/go/varar"
)

// BuildRegistry builds the step registry for a run.
type BuildRegistry func() core.Registry

// ContextFactory maps a step file to its fresh initial state, for states that
// acquire nothing. A state that acquires a resource uses a varar.StateFactory
// instead, which receives the example's run context (ADR 0021).
type ContextFactory = func(file string) any

// Case is one enumerated test case: an example (Run non-nil), a drift finding
// (DriftMessage non-empty), or a plan diagnostic (DiagnosticMessage non-empty).
type Case struct {
	Name         string
	Source       string
	Rel          string
	run          func() *core.StepFailure
	index        int
	DriftMessage string
	// An authoring mistake the planner reported (ADR 0016): an ambiguous step,
	// a broken reference. It fails the run — the oath may plan to no example at
	// all, and a suite must not go green having checked nothing.
	DiagnosticMessage string
	// The example's identity in the run-result payload (ADR 0014): its name and
	// the 1-based source lines of its steps. Empty for a drift case.
	ExampleName string
	Lines       []int
	// The other documents this example's steps were spliced in from (ADR 0016),
	// as path→source, for the run record's hashes.
	referenced map[string]string
	// Skipped is true when the run picked a group (ADR 0020) this example is
	// not in: it never runs, is reported with go test's own skip, and is
	// recorded as skipped.
	Skipped bool
	// The example's identity and tags, as a group's selector sees them.
	key  string
	tags []string
}

// Collect enumerates every example (and any drift) matched by varar.config.json
// under root, without touching a *testing.T — the unit-testable core of Run.
// Drift is reconciled here: a clean run rewrites the baseline; when update is
// false each drifted paragraph becomes a failing Case. Whenever the baseline is
// rewritten, each paragraph that became an example since the previous one is
// reported on stderr (#120) — a notice, never a failure.
func Collect[F varar.Factory](root string, build BuildRegistry, ctx F, update bool) ([]Case, error) {
	return CollectTo(root, build, ctx, update, os.Stderr)
}

// CollectTo is Collect with the new-example notices (#120) written to notices
// instead of stderr.
func CollectTo[F varar.Factory](root string, build BuildRegistry, ctx F, update bool, notices io.Writer) ([]Case, error) {
	return CollectGroupTo(root, build, ctx, update, "", notices)
}

// CollectGroupTo is CollectTo for a run that picked group with VARAR_GROUP
// (ADR 0020); "" picks none. Every example is still planned, and drift and
// diagnostics still cover them all — varar.lock never depends on the group —
// but an example outside the group is a Skipped case, and the factory receives
// the group on its run context. An undeclared group, a missing selection file
// or a selection file line that selects nothing is an error: the run fails
// before any example runs.
func CollectGroupTo[F varar.Factory](root string, build BuildRegistry, ctx F, update bool, group string, notices io.Writer) ([]Case, error) {
	states := varar.GroupStates(ctx, group)
	cfg, err := config.ReadConfig(root)
	if err != nil {
		return nil, err
	}
	var cases []Case
	oaths := runner.FindOaths(cfg, root)

	var selector core.ResolvedSelector
	if group != "" {
		oathPaths := make([]string, 0, len(oaths))
		for _, oathPath := range oaths {
			rel, relErr := filepath.Rel(root, oathPath)
			if relErr != nil {
				rel = filepath.Base(oathPath)
			}
			oathPaths = append(oathPaths, filepath.ToSlash(rel))
		}
		if selector, err = runner.ResolveGroup(root, cfg, group, oathPaths); err != nil {
			return nil, err
		}
	}

	// Drop baselines for oaths the config no longer discovers. Reconciliation is
	// per-oath and never sees a path that has gone, so the lock would otherwise
	// accumulate dead entries forever (#70). Once per run, keyed off the config
	// globs — which here IS the full set, since Collect always discovers
	// everything (`go test -run` filters the subtests, not the discovery).
	keep := make([]string, 0, len(oaths))
	for _, oathPath := range oaths {
		rel, relErr := filepath.Rel(root, oathPath)
		if relErr != nil {
			rel = filepath.Base(oathPath)
		}
		keep = append(keep, filepath.ToSlash(rel))
	}
	core.PruneBaselines(runner.NewFileBaselineStore(root), keep, update)

	// Whether a section is a standalone example depends on whether another oath
	// references it, which is whole-project knowledge (ADR 0016). Built from the
	// config globs — the full set, for the same reason baseline pruning is.
	workspace := projectWorkspace(oaths, root)

	for _, oathPath := range oaths {
		sourceBytes, _ := os.ReadFile(oathPath)
		source := string(sourceBytes)
		rel, relErr := filepath.Rel(root, oathPath)
		if relErr != nil {
			rel = filepath.Base(oathPath)
		}
		rel = filepath.ToSlash(rel)

		// `rel` (workspace-relative, POSIX), not the basename: doc.path is an
		// oath's identity in every port, and a basename cannot tell two
		// same-named oaths apart or anchor a relative reference (ADR 0016).
		// The config's `diagnostics` decides whether a configurable diagnostic
		// is an error, and so whether it fails the run below.
		plan := runner.PlanOathWithLevels(rel, source, build(), workspace, cfg.Diagnostics)
		// One failing case per error-severity plan diagnostic, named and worded
		// the same in every port (collectVararExamples in @varar/vitest).
		for _, d := range plan.Diagnostics {
			if d.Severity != core.SeverityError {
				continue
			}
			cases = append(cases, Case{
				Name:   rel + "::varar:diagnostic:" + d.Code.String(),
				Source: source,
				Rel:    rel,
				DiagnosticMessage: fmt.Sprintf("%s:%d:%d: %s",
					rel, d.Span.StartLine, d.Span.StartCol, d.Message),
			})
		}
		for i, display := range runner.ExampleNames(plan) {
			index := i
			src := source
			r := rel
			p := plan
			example := p.Examples[index]
			// Lines in THIS oath. A step a reference block spliced in from
			// another oath (ADR 0016) contributes none: its line belongs to that
			// document, and a line-wash renderer would decorate an unrelated
			// sentence here.
			var lines []int
			for _, step := range example.Steps {
				if step.DocPath != "" {
					continue
				}
				if len(lines) == 0 || lines[len(lines)-1] != step.MatchSpan.StartLine {
					lines = append(lines, step.MatchSpan.StartLine)
				}
			}
			refs := referencedSources(p, workspace)
			cases = append(cases, Case{
				Name:        r + "::" + display,
				Source:      src,
				Rel:         r,
				index:       index,
				run:         func() *core.StepFailure { return runner.RunExampleWithStates(p, states, index, root) },
				ExampleName: example.Name,
				Lines:       lines,
				referenced:  refs,
				key:         example.Key,
				tags:        example.Tags,
			})
		}

		// Drift reconciliation: rewrites the baseline on a clean run; each
		// drifted paragraph becomes a failing case (ADR 0002). A paragraph that
		// became an example as the baseline was rewritten is only reported (#120).
		store := runner.NewFileBaselineStore(root)
		doc := core.Parse(rel, source)
		drifts, fresh := core.ReconcileDriftReportingNew(store, rel, doc, plan, update)
		for _, example := range fresh {
			fmt.Fprintln(notices, core.NewExampleNotice(rel, example))
		}
		for _, drifted := range drifts {
			cases = append(cases, Case{
				Name:         rel + "::varar:drift:" + strconv.Itoa(drifted.Line),
				Source:       source,
				Rel:          rel,
				DriftMessage: core.DriftMessage(drifted),
			})
		}
	}
	if selector != nil {
		if err := markSkipped(cases, selector); err != nil {
			return nil, err
		}
	}
	return cases, nil
}

// selectableCase is an example case as a group's selector sees it.
type selectableCase struct {
	at      int
	example core.SelectableExample
}

func (c selectableCase) Selectable() core.SelectableExample { return c.example }

// markSkipped skips every example case the selector does not pick. `go test`
// plans the whole project at once, so the selector sees every example in one
// call: a selection file line that selects nothing is an error for the run.
func markSkipped(cases []Case, selector core.ResolvedSelector) error {
	var examples []selectableCase
	for i, c := range cases {
		if c.run == nil {
			continue
		}
		examples = append(examples, selectableCase{at: i, example: core.SelectableExample{OathPath: c.Rel, Key: c.key, Tags: c.tags}})
	}
	selected, err := core.SelectExamples(selector, examples)
	if err != nil {
		return err
	}
	picked := map[int]bool{}
	for _, ex := range selected {
		picked[ex.at] = true
	}
	for _, ex := range examples {
		cases[ex.at].Skipped = !picked[ex.at]
	}
	return nil
}

// Run enumerates the oaths under root and reports one Go subtest per example
// (and per drift finding and plan diagnostic). VARAR_UPDATE=1/true accepts drift instead of failing.
//
// ctx is the state factory: a func(file string) any, or — for a state that
// acquires something to release when the example ends — a varar.StateFactory,
// func(file string, run *varar.RunContext) (any, error) (ADR 0021).
func Run[F varar.Factory](t *testing.T, root string, build BuildRegistry, ctx F) {
	t.Helper()
	update := isUpdate()
	// The group VARAR_GROUP picked (ADR 0020), or "" for every example.
	group := runner.GroupFromEnv(os.Getenv)
	cases, err := CollectGroupTo(root, build, ctx, update, group, os.Stderr)
	if err != nil {
		t.Fatalf("var: %v", err)
	}
	// Run results for the language server (ADR 0014). `go test` has no end-of-run
	// hook, so the collector is flushed once every subtest has finished — t.Run
	// with a non-parallel subtest returns only after it completes.
	results := runner.NewGroupResults(group)
	for _, c := range cases {
		c := c
		t.Run(c.Name, func(t *testing.T) {
			if c.DriftMessage != "" {
				t.Error(c.DriftMessage)
				return
			}
			// No run record: the run result records examples only.
			if c.DiagnosticMessage != "" {
				t.Error(c.DiagnosticMessage)
				return
			}
			if c.Skipped {
				// Recorded before t.Skip, which ends the subtest.
				results.Record(c.Rel, c.Source, core.ExampleResult{
					Name: c.ExampleName, Status: core.StatusSkipped, Lines: c.Lines,
				}, c.referenced)
				t.Skip("not in the group picked with VARAR_GROUP=" + group)
			}
			for _, message := range runExample(c, results) {
				t.Error(message)
			}
		})
	}
	results.FlushAll(root)
}

// runExample runs one example case, records its outcome in results, and
// returns what the subtest reports, one t.Error each — nothing when it passed.
func runExample(c Case, results *runner.Results) []string {
	failure := c.run()
	if failure == nil {
		results.Record(c.Rel, c.Source, core.ExampleResult{
			Name: c.ExampleName, Status: core.StatusPassed, Lines: c.Lines,
		}, c.referenced)
		return nil
	}
	// Recorded from the failure itself: ToFailure reads the anchor the executor
	// attached to it, so an editor underlines the failing step. Errors raised
	// while releasing the state (ADR 0021) are recorded beside it, on the
	// example's first line.
	line := 0
	if len(c.Lines) > 0 {
		line = c.Lines[0]
	}
	own, released := core.ToExampleFailures(*failure, c.Rel, line)
	results.Produce(core.ProducedFiles(*failure))
	results.Record(c.Rel, c.Source, core.ExampleResult{
		Name:            c.ExampleName,
		Status:          core.StatusFailed,
		Lines:           c.Lines,
		Failure:         own,
		ReleaseFailures: released,
	}, c.referenced)
	return failureMessages(*failure, c.Source, c.Rel)
}

// failureMessages is what a failed example reports: the example's own failure
// first, then every error raised while releasing its state (ADR 0021). An
// example whose steps passed reports only the release errors.
func failureMessages(failure core.StepFailure, source, rel string) []string {
	var messages []string
	if failure.Error.Kind != core.SERelease {
		messages = append(messages, runner.RenderFailure(failure, source, rel))
	}
	for _, err := range failure.ReleaseErrors {
		messages = append(messages, "releasing the example's state failed: "+err.Error())
	}
	return messages
}

func isUpdate() bool {
	switch os.Getenv("VARAR_UPDATE") {
	case "1", "true":
		return true
	}
	return false
}

// projectWorkspace parses every discovered oath so references resolve and
// consumed sections are recognised. Parsing runs no step code, so this is cheap.
func projectWorkspace(oaths []string, root string) core.OathWorkspace {
	docs := make([]core.Doc, 0, len(oaths))
	for _, oathPath := range oaths {
		sourceBytes, err := os.ReadFile(oathPath)
		if err != nil {
			continue
		}
		rel, relErr := filepath.Rel(root, oathPath)
		if relErr != nil {
			rel = filepath.Base(oathPath)
		}
		docs = append(docs, core.Parse(filepath.ToSlash(rel), string(sourceBytes)))
	}
	return core.BuildWorkspace(docs)
}

// referencedSources is the source of every oath this plan's steps were spliced
// in from (ADR 0016). Their hashes go in the run record, so a consumer can tell
// a stale failure from a live one.
func referencedSources(plan core.ExecutionPlan, workspace core.OathWorkspace) map[string]string {
	var out map[string]string
	for _, example := range plan.Examples {
		for _, step := range example.Steps {
			if step.DocPath == "" {
				continue
			}
			doc, ok := workspace.Docs[step.DocPath]
			if !ok {
				continue
			}
			if out == nil {
				out = map[string]string{}
			}
			out[step.DocPath] = doc.Source
		}
	}
	return out
}
