package core

// Groups the flat scanner output into Examples, tracking a heading scope stack —
// port of structurer.ts / structurer.rs.
//
// This is pure syntax — it does NOT decide where one example ends and the next
// begins. Each candidate records PrecededByDelimiter (a heading or `---` sits
// before it), and the planner groups adjacent matching candidates into examples
// using that flag, which candidates match a step, and what each candidate is
// and ends with. See ADR 0012 and ADR 0022.

import (
	"regexp"
	"sort"
	"strings"
)

type scopeEntry struct {
	level int
	text  string
	tags  []string
}

// tagTokenRE is a tag name (ADR 0020): lower-case letters, digits and hyphens,
// not starting with a hyphen. The same rule names a group.
var tagTokenRE = regexp.MustCompile(`^@([a-z0-9][a-z0-9-]*)$`)

// TagsOf returns the tags of a comment whose WHOLE content is `@name` tokens
// separated by whitespace, or (nil, false) for any other comment — which is
// simply ignored.
func TagsOf(commentText string) ([]string, bool) {
	tokens := strings.Fields(commentText)
	if len(tokens) == 0 {
		return nil, false
	}
	tags := make([]string, 0, len(tokens))
	for _, token := range tokens {
		m := tagTokenRE.FindStringSubmatch(token)
		if m == nil {
			return nil, false
		}
		tags = append(tags, m[1])
	}
	return tags, true
}

// unionTags is the sorted, de-duplicated union of tag lists. Never nil.
func unionTags(lists ...[]string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, list := range lists {
		for _, tag := range list {
			if !seen[tag] {
				seen[tag] = true
				out = append(out, tag)
			}
		}
	}
	sort.Strings(out)
	return out
}

// pendingTagComment is a tag comment waiting for the block after it to say
// what it tags.
type pendingTagComment struct {
	tags []string
	span Span
}

// structure groups blocks (scanned from the source idx indexes) into a Doc.
func structure(path string, idx *sourceIndex, blocks []Block) Doc {
	var examples []Example
	orphanAttachments := []Block{}
	headings := []Heading{}
	var scopeStack []scopeEntry
	tagComments := []TagComment{}
	// Tags on the whole oath: a tag comment above its first heading.
	var oathTags []string
	var pending *pendingTagComment
	settle := func(target TagTarget, example int) []string {
		if pending == nil {
			return nil
		}
		c := TagComment{Tags: pending.tags, Span: pending.span, Target: target}
		if target == TagTargetExample {
			n := example
			c.Example = &n
		}
		tags := pending.tags
		pending = nil
		tagComments = append(tagComments, c)
		return tags
	}
	lastExampleIdx := -1
	attachmentOpen := false
	// A heading or thematic break seen since the previous candidate — the next
	// candidate is then delimiter-preceded. Starts true so the first candidate in
	// the file counts as delimiter-preceded (nothing to merge into).
	delimiterPending := true

	for _, block := range blocks {
		// A tag comment followed by a table, a fence or a `---` tags nothing.
		switch block.(type) {
		case Table, Fence, Image, ThematicBreak:
			settle(TagTargetNothing, -1)
		}
		switch b := block.(type) {
		case Comment:
			// Not prose, not a delimiter: it leaves the open example and any
			// attachment window as they were. Only a tag comment means anything.
			settle(TagTargetNothing, -1)
			if tags, ok := TagsOf(b.Text); ok {
				pending = &pendingTagComment{tags: tags, span: b.Span}
			}
		case Heading:
			var sectionTags []string
			if pending != nil {
				if len(headings) == 0 {
					oathTags = unionTags(oathTags, settle(TagTargetOath, -1))
				} else {
					sectionTags = settle(TagTargetSection, -1)
				}
			}
			headings = append(headings, b)
			// Pop deeper-or-equal-level entries before pushing the new heading.
			for len(scopeStack) > 0 && scopeStack[len(scopeStack)-1].level >= b.Level {
				scopeStack = scopeStack[:len(scopeStack)-1]
			}
			scopeStack = append(scopeStack, scopeEntry{level: b.Level, text: b.Text, tags: sectionTags})
			attachmentOpen = false
			delimiterPending = true
		case Paragraph, ListItem, Blockquote:
			blockSpan := blockSpanOf(block)
			own := settle(TagTargetExample, len(examples))
			lists := [][]string{oathTags}
			for _, e := range scopeStack {
				lists = append(lists, e.tags)
			}
			examples = append(examples, Example{
				ScopeStack:          scopeTexts(scopeStack),
				Span:                blockSpan,
				Body:                []Block{block},
				PrecededByDelimiter: delimiterPending,
				Tags:                unionTags(append(lists, own)...),
			})
			lastExampleIdx = len(examples) - 1
			attachmentOpen = true
			delimiterPending = false
		case Table, Fence, Image:
			target := -1
			if attachmentOpen {
				target = lastExampleIdx
			}
			if target >= 0 {
				blockSpan := blockSpanOf(block)
				examples[target].Span = idx.spanAt(examples[target].Span.StartOffset, blockSpan.EndOffset)
				examples[target].Body = append(examples[target].Body, block)
			} else {
				orphanAttachments = append(orphanAttachments, block)
			}
		case ThematicBreak:
			attachmentOpen = false
			delimiterPending = true
		}
	}

	settle(TagTargetNothing, -1)
	if examples == nil {
		examples = []Example{}
	}
	// A tag comment above the first heading tags the whole oath, including the
	// candidates already seen above it.
	if len(oathTags) > 0 {
		tagged := make([]Example, len(examples))
		for i, ex := range examples {
			ex.Tags = unionTags(ex.Tags, oathTags)
			tagged[i] = ex
		}
		examples = tagged
	}
	return Doc{
		Path:              path,
		Source:            idx.source,
		Examples:          examples,
		OrphanAttachments: orphanAttachments,
		Headings:          headings,
		TagComments:       tagComments,
	}
}

func scopeTexts(scopeStack []scopeEntry) []string {
	out := make([]string, len(scopeStack))
	for i, e := range scopeStack {
		out[i] = e.text
	}
	return out
}
