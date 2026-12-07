package core

import (
	"reflect"
	"testing"
)

// ADR 0020 §4: HTML comment blocks and tag comments. Port of
// tag-comments.test.ts.

func TestTagsOfReadsACommentOfOnlyTagTokens(t *testing.T) {
	cases := map[string][]string{
		" @browser  @smoke ": {"browser", "smoke"},
		"@a-1":               {"a-1"},
	}
	for text, want := range cases {
		got, ok := TagsOf(text)
		if !ok || !reflect.DeepEqual(got, want) {
			t.Errorf("TagsOf(%q) = %v, %v; want %v", text, got, ok, want)
		}
	}
}

func TestTagsOfIgnoresAnyOtherComment(t *testing.T) {
	for _, text := range []string{"", "@browser and more", "@Browser", "@-x", "a note"} {
		if got, ok := TagsOf(text); ok {
			t.Errorf("TagsOf(%q) = %v; want not a tag comment", text, got)
		}
	}
}

func TestACommentIsItsOwnBlockAndLeavesTheKey(t *testing.T) {
	doc := Parse("x.md", "# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n")
	if len(doc.Examples) != 1 {
		t.Fatalf("examples = %d, want 1", len(doc.Examples))
	}
	if !reflect.DeepEqual(doc.Examples[0].Tags, []string{"a"}) {
		t.Errorf("tags = %v", doc.Examples[0].Tags)
	}
	if got := textOf(doc.Examples[0].Body[0]); got != "I add 1.\nI add 2." {
		t.Errorf("text = %q", got)
	}
}

func TestACommentInterruptsAParagraph(t *testing.T) {
	doc := Parse("x.md", "I add 1.\n<!-- @a -->\nI add 2.\n")
	if len(doc.Examples) != 2 {
		t.Fatalf("examples = %d, want 2", len(doc.Examples))
	}
	if doc.Examples[1].PrecededByDelimiter {
		t.Error("a comment must not be a delimiter")
	}
	if !reflect.DeepEqual(doc.Examples[0].Tags, []string{}) || !reflect.DeepEqual(doc.Examples[1].Tags, []string{"a"}) {
		t.Errorf("tags = %v, %v", doc.Examples[0].Tags, doc.Examples[1].Tags)
	}
}

func TestAMultiLineCommentEndsOnTheLineHoldingTheClose(t *testing.T) {
	doc := Parse("x.md", "<!--\n@a\n@b\n-->\nText.\n")
	if len(doc.TagComments) != 1 {
		t.Fatalf("tag comments = %d, want 1", len(doc.TagComments))
	}
	if !reflect.DeepEqual(doc.TagComments[0].Tags, []string{"a", "b"}) {
		t.Errorf("comment tags = %v", doc.TagComments[0].Tags)
	}
	if !reflect.DeepEqual(doc.Examples[0].Tags, []string{"a", "b"}) {
		t.Errorf("example tags = %v", doc.Examples[0].Tags)
	}
}

func TestTextAfterTheCloseMakesTheCommentMoreThanTags(t *testing.T) {
	doc := Parse("x.md", "<!-- @a --> trailing\n\nText.\n")
	if len(doc.TagComments) != 0 {
		t.Errorf("tag comments = %v, want none", doc.TagComments)
	}
}

func TestATagCommentAboveTheFirstHeadingTagsTheWholeOath(t *testing.T) {
	doc := Parse("x.md", "Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n")
	if doc.TagComments[0].Target != TagTargetOath {
		t.Errorf("target = %s", doc.TagComments[0].Target)
	}
	got := make([][]string, len(doc.Examples))
	for i, ex := range doc.Examples {
		got[i] = ex.Tags
	}
	want := [][]string{{"all"}, {"all"}, {"all"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("tags = %v, want %v", got, want)
	}
}

func TestASectionTagEndsWhereAHeadingOfTheSameLevelStarts(t *testing.T) {
	doc := Parse("x.md", "# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n")
	got := make([][]string, len(doc.Examples))
	for i, ex := range doc.Examples {
		got[i] = ex.Tags
	}
	want := [][]string{{"s"}, {}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("tags = %v, want %v", got, want)
	}
}

func TestATagCommentBeforeATableOrAtTheEndTagsNothing(t *testing.T) {
	doc := Parse("x.md", "<!-- @t -->\n| a |\n| - |\n| 1 |\n\n<!-- @end -->\n")
	var targets []TagTarget
	for _, c := range doc.TagComments {
		targets = append(targets, c.Target)
		if c.Example != nil {
			t.Errorf("a comment that tags nothing names example %d", *c.Example)
		}
	}
	if !reflect.DeepEqual(targets, []TagTarget{TagTargetNothing, TagTargetNothing}) {
		t.Errorf("targets = %v", targets)
	}
}
