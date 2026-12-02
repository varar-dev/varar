// Go sibling of matching.steps.ts (bundle 26-partial-table-records).
package fixture

import (
	"strconv"

	"github.com/varar-dev/varar/go/varar"
)

// verdict: how far apart the two days are decides it — the same day is high,
// up to two days medium, three days low, and beyond that no match.
func verdict(paid, posted string) string {
	p, _ := strconv.Atoi(paid)
	q, _ := strconv.Atoi(posted)
	days := q - p
	if days < 0 {
		days = -days
	}
	switch {
	case days == 0:
		return "high"
	case days <= 2:
		return "medium"
	case days == 3:
		return "low"
	default:
		return "no match"
	}
}

func Register(s *varar.Steps[varar.Value]) {
	// A whole-table check that returns records with only the column it computes
	// (#114): the inputs and the "why" column are for people, and are not checked.
	s.Sensor("Each pair below is judged on its days alone:",
		func(state varar.Value, table [][]string) ([]map[string]string, error) {
			out := []map[string]string{}
			for _, row := range table[1:] {
				paid, posted := "", ""
				if len(row) > 0 {
					paid = row[0]
				}
				if len(row) > 1 {
					posted = row[1]
				}
				out = append(out, map[string]string{"verdict": verdict(paid, posted)})
			}
			return out, nil
		})
	// A misspelt key names no column, so it is a shape error rather than a row
	// that silently checks nothing.
	s.Sensor("Each pair below is judged with a typo:",
		func(state varar.Value, table [][]string) ([]map[string]string, error) {
			out := []map[string]string{}
			for range table[1:] {
				out = append(out, map[string]string{"verdcit": "high"})
			}
			return out, nil
		})
}

func State() varar.Value {
	return varar.NullValue
}
