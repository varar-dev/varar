package core

// Parse is the top-level parse entry point: scan then structure — port of
// parse.ts / parse.rs.
func Parse(path, source string) Doc {
	idx := newSourceIndex(source)
	return structure(path, idx, scan(idx))
}
