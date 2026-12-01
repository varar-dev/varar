//go:build unix

package core

import (
	"fmt"
	"math"
	"strings"
	"syscall"
	"testing"
	"time"
)

// Parsing and planning an oath must cost time proportional to its length.
// Taking each span by walking the source from its first character made both
// quadratic, and nothing noticed until a 107-oath suite spent minutes loading
// (varar-dev/varar#130). Port of typescript/packages/core/tests/scaling.test.ts.
//
// The check never reads a number of milliseconds. It gives the same amount of
// text to both sides — one long oath, and the same number of lines as many
// short ones — and compares the CPU time each takes. Linear work costs the two
// about the same; quadratic work costs the long oath scalingCopies times more.
// Both sides run for about as long and allocate about as much, and they are
// measured in turns, so a busy machine, the garbage collector and the scheduler
// weigh on both alike; CPU time leaves out the time spent waiting for a core.
// The bound sits between 1× and scalingCopies× with a factor of three or more
// to spare on either side.
const (
	scalingShortLines = 100
	scalingCopies     = 16
	scalingBound      = 5
	scalingRounds     = 5
)

func scalingOath(lines int) string {
	out := []string{"# Rules", ""}
	for i := 0; i < lines; i++ {
		if i%20 == 0 {
			out = append(out, "", fmt.Sprintf("## Rule %d", i), "")
		}
		if i%4 == 3 {
			out = append(out, "", "| role | page | ok |", "|---|---|---|", fmt.Sprintf("| r%d | p%d | yes |", i, i), "")
		} else {
			// Astral characters keep the UTF-16 bookkeeping on its slow path.
			out = append(out, fmt.Sprintf("- A user with role r%d opens the page p%d. Then the title is visible 😀.", i, i))
		}
	}
	return strings.Join(out, "\n") + "\n"
}

func cpuTime() time.Duration {
	var usage syscall.Rusage
	_ = syscall.Getrusage(syscall.RUSAGE_SELF, &usage)
	return time.Duration(usage.Utime.Nano() + usage.Stime.Nano())
}

func cpuSeconds(f func()) float64 {
	start := cpuTime()
	f()
	return (cpuTime() - start).Seconds()
}

func TestParsingAndPlanningIsLinearInTheLengthOfTheOath(t *testing.T) {
	registry := registryOf(t, "a user with role {word} opens the page {word}", "the title is visible 😀")
	run := func(source string) {
		planned := Plan(Parse("rules.md", source), registry, EmptyWorkspace())
		// Guard the test itself: the oath must be matching steps, not skipping them.
		if len(planned.Examples) == 0 {
			t.Fatal("no examples planned")
		}
	}
	short := scalingOath(scalingShortLines)
	long := scalingOath(scalingShortLines * scalingCopies)
	manyShort := func() {
		for i := 0; i < scalingCopies; i++ {
			run(short)
		}
	}
	oneLong := func() { run(long) }

	// Warm up both before measuring either.
	manyShort()
	oneLong()
	shortS, longS := math.Inf(1), math.Inf(1)
	for i := 0; i < scalingRounds; i++ {
		shortS = math.Min(shortS, cpuSeconds(manyShort))
		longS = math.Min(longS, cpuSeconds(oneLong))
	}
	if longS/shortS >= scalingBound {
		t.Fatalf("%d oaths of %d lines: %gs CPU; one of %d: %gs CPU (ratio %.1f, bound %d)",
			scalingCopies, scalingShortLines, shortS, scalingShortLines*scalingCopies, longS, longS/shortS, scalingBound)
	}
	t.Logf("ratio %.2f (%gs vs %gs)", longS/shortS, longS, shortS)
}
