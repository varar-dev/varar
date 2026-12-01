package core

import (
	"regexp"
	"sort"
)

// stepScan is what the matcher needs from a step expression, derived once when
// the step is registered rather than once per sentence it is tried against.
type stepScan struct {
	// pattern is the expression's regexp without its `^…$` anchors, so it finds
	// the expression anywhere in a sentence. nil when that does not compile.
	pattern *regexp.Regexp
	// keywords are words every sentence matching this expression must contain
	// as whole words — see keywordsOf. Empty when the expression guarantees
	// none.
	keywords []string
}

// stepIndex says which steps can possibly match a sentence, answered from the
// words in it. Without it every step's pattern runs against every sentence, and
// matching a project costs sentences × steps; with it, a sentence only pays for
// the steps that share a word with it (varar-dev/varar#130).
//
// It is an optimisation and nothing else: the candidates it returns are a
// superset of the steps that match, in registration order, so the matcher finds
// exactly the hits it would find by trying them all. Port of step-index.ts.
type stepIndex struct {
	// byKeyword holds step positions (indexes into the registry's Steps), each
	// filed under the one keyword of its expression that fewest other steps
	// share.
	byKeyword map[string][]int
	// unindexed holds steps whose expression guarantees no word — always
	// candidates.
	unindexed []int
}

func newStepScan(c *compiledExpression) stepScan {
	// cucumber-expressions anchors its regexp (`^…$`); strip the anchors to scan
	// for the expression inside a longer sentence.
	pattern, err := regexp.Compile(stripAnchors(c.regexpSource))
	if err != nil {
		pattern = nil
	}
	return stepScan{pattern: pattern, keywords: keywordsOf(c.source)}
}

// keywordsOf returns the words of an expression's literal text that any
// matching sentence must contain *as whole words*, so that looking a sentence's
// own words up finds the expression.
//
// Only top-level literal text counts: a parameter matches anything, an optional
// `(s)` may be absent, an alternation `a/b` is one of several. And only a word
// with literal text on both sides of it: the neighbours are then part of every
// match, so the word is delimited in the sentence exactly as it is in the
// expression. A word at either end of a literal run touches a parameter, a
// group, or the edge of the match, and can be glued to more word characters
// there — `{int}kg` matches inside `5kg`, and `log in` matches inside `blog in`.
// Such an expression is still found, through another of its words or by being
// tried against every sentence.
//
// step-index.ts reads the literal text off the cucumber-expressions AST. The Go
// library (v6, ADR 0010) has no AST — it rewrites the source with regexps — so
// the literal text is read conservatively from the source instead: everything
// from a `{` or `(` to its closing brace or parenthesis is not literal, and
// neither is any whitespace-delimited chunk containing one of those, a `/`
// (the library's alternation covers the whole chunk) or a `\` (escapes). Every
// other character the library escapes into its regexp verbatim. Leaving out
// too much only costs speed; counting a word that is not literal would lose
// matches. Go strings hold no lone surrogates, so step-index.ts's rule about
// them has nothing to guard here.
func keywordsOf(expression string) []string {
	runes := []rune(expression)
	literal := make([]bool, len(runes))
	for i := range literal {
		literal[i] = true
	}
	for i := 0; i < len(runes); i++ {
		var closing rune
		switch runes[i] {
		case '{':
			closing = '}'
		case '(':
			closing = ')'
		default:
			continue
		}
		j := i
		for j < len(runes) && runes[j] != closing {
			literal[j] = false
			j++
		}
		if j < len(runes) {
			literal[j] = false
		}
		i = j
	}
	for start := 0; start < len(runes); {
		if isRE2Space(runes[start]) {
			start++
			continue
		}
		end := start
		special := false
		for end < len(runes) && !isRE2Space(runes[end]) {
			r := runes[end]
			special = special || !literal[end] || r == '/' || r == '\\' || r == ')' || r == '}'
			end++
		}
		if special {
			for k := start; k < end; k++ {
				literal[k] = false
			}
		}
		start = end
	}

	var keywords []string
	seen := map[string]bool{}
	for start := 0; start < len(runes); {
		if !literal[start] {
			start++
			continue
		}
		end := start
		for end < len(runes) && literal[end] {
			end++
		}
		run := string(runes[start:end])
		for _, w := range wordsIn(run) {
			interior := w.start > 0 && w.end < len(run)
			if interior && !seen[w.text] {
				seen[w.text] = true
				keywords = append(keywords, w.text)
			}
		}
		start = end
	}
	return keywords
}

// isRE2Space is RE2's `\s` — the whitespace the library's alternation pattern
// stops at.
func isRE2Space(r rune) bool {
	return r == ' ' || r == '\t' || r == '\n' || r == '\f' || r == '\r'
}

// word is one maximal run of letters, digits and underscores, with its byte
// range in the string it was found in.
type word struct {
	text  string
	start int
	end   int
}

// wordsIn finds the words of s: what `[\p{L}\p{N}_]+` finds, without a regexp.
func wordsIn(s string) []word {
	var out []word
	start := -1
	for i, r := range s {
		if isWordChar(r) {
			if start < 0 {
				start = i
			}
			continue
		}
		if start >= 0 {
			out = append(out, word{text: s[start:i], start: start, end: i})
			start = -1
		}
	}
	if start >= 0 {
		out = append(out, word{text: s[start:], start: start, end: len(s)})
	}
	return out
}

func newStepIndex(steps []*StepRegistration) *stepIndex {
	frequency := map[string]int{}
	for _, step := range steps {
		for _, k := range step.scan.keywords {
			frequency[k]++
		}
	}
	idx := &stepIndex{byKeyword: map[string][]int{}}
	for position, step := range steps {
		// File the step under its rarest keyword (the first of them on a tie),
		// so a common word like `the` does not make it a candidate for every
		// sentence.
		rarest := ""
		for _, k := range step.scan.keywords {
			if rarest == "" || frequency[k] < frequency[rarest] {
				rarest = k
			}
		}
		if rarest == "" {
			idx.unindexed = append(idx.unindexed, position)
			continue
		}
		idx.byKeyword[rarest] = append(idx.byKeyword[rarest], position)
	}
	return idx
}

// candidates returns the positions of the steps worth trying against sentence,
// in registration order — the order the matcher reports hits in, which decides
// how ties read in an ambiguity diagnostic.
func (idx *stepIndex) candidates(steps []*StepRegistration, sentence string) []int {
	words := map[string]bool{}
	for _, w := range wordsIn(sentence) {
		words[w.text] = true
	}
	out := append([]int{}, idx.unindexed...)
	for w := range words {
		for _, position := range idx.byKeyword[w] {
			// Filed under one keyword, but a match needs all of them.
			all := true
			for _, k := range steps[position].scan.keywords {
				if !words[k] {
					all = false
					break
				}
			}
			if all {
				out = append(out, position)
			}
		}
	}
	sort.Ints(out)
	return out
}
