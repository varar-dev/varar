package core

import (
	"reflect"
	"testing"
)

// A relative link that climbs above the workspace root keeps its leading
// "../" — the oath-path convention spells an oath outside the root that way.
func TestReferenceAboveWorkspaceRootKeepsLeadingDotDot(t *testing.T) {
	cases := []struct {
		from, text, wantPath, wantSlug string
	}{
		{"varar/a.md", "[Up](../../shared/b.md#setup)", "../shared/b.md", "setup"},
		{"../outside/a.md", "[Up](../b.md)", "../b.md", ""},
		{"varar/a.md", "[Sibling](./b.md#setup)", "varar/b.md", "setup"},
	}
	for _, c := range cases {
		ref := ReferenceOf(c.text, c.from)
		if ref == nil {
			t.Fatalf("%q from %q: expected a reference, got nil", c.text, c.from)
		}
		if ref.Path != c.wantPath || ref.Slug != c.wantSlug {
			t.Errorf("%q from %q: got path %q slug %q, want path %q slug %q",
				c.text, c.from, ref.Path, ref.Slug, c.wantPath, c.wantSlug)
		}
	}
}

func TestJoinPosixKeepsUnpoppableDotDot(t *testing.T) {
	cases := []struct{ dir, rel, want string }{
		{"varar", "../../shared/b.md", "../shared/b.md"},
		{"../outside", "../b.md", "../b.md"},
		{"", "../b.md", "../b.md"},
		{"a/b", "../c.md", "a/c.md"},
		{"a", "./b.md", "a/b.md"},
	}
	for _, c := range cases {
		if got := JoinPosix(c.dir, c.rel); got != c.want {
			t.Errorf("JoinPosix(%q, %q) = %q, want %q", c.dir, c.rel, got, c.want)
		}
	}
}

// #220: the steps a reference block splices in are part of the example.
func TestASensorThatAReferenceSplicesInCountsForTheExampleItJoins(t *testing.T) {
	r := CreateRegistry()
	for _, step := range []struct {
		expression string
		kind       *StepKind
	}{
		{"{word} borrows {string}", stimulusKind()},
		{"She owes {string}", sensorKind()},
	} {
		next, err := AddStep(r, step.expression, "library.steps.go", 1, NoopHandler(), step.kind)
		if err != nil {
			t.Fatalf("add step %q: %v", step.expression, err)
		}
		r = next
	}
	docs := []Doc{
		Parse("varar/fees.md", "# Fees\n\nMaya borrows \"Emma\".\n\n[Owing](./owing.md)\n"),
		Parse("varar/owing.md", "# Owing\n\nShe owes \"£2.50\".\n"),
	}
	p := Plan(docs[0], r, BuildWorkspace(docs))
	if len(p.Examples) != 1 {
		t.Fatalf("expected 1 example, got %d", len(p.Examples))
	}
	kinds := []StepKind{}
	for _, step := range p.Examples[0].Steps {
		kinds = append(kinds, *step.StepDef.Kind)
	}
	if !reflect.DeepEqual(kinds, []StepKind{Stimulus, Sensor}) {
		t.Errorf("kinds got %v", kinds)
	}
	if len(p.Diagnostics) != 0 {
		t.Errorf("unexpected diagnostics: %+v", p.Diagnostics)
	}
}
