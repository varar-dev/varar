#!/usr/bin/env bash
#
# Merge several lcov files that measure overlapping sources into one, on stdout.
#
#   scripts/lcov-merge.sh a.lcov b.lcov > merged.lcov
#
# Concatenating lcov files is only right when no source file appears twice. The
# Dart workspace measures the same five packages from every package's test run
# (the core is mostly exercised by the conformance package), so the records
# overlap: this sums each line's hits across inputs and recomputes LF/LH, which
# is what scripts/coverage-summary.sh reads. Only line records (SF/DA/LF/LH)
# are carried — the inputs have nothing else.
set -euo pipefail

awk -F: '
  /^SF:/ { file = substr($0, 4); if (!(file in seen)) { seen[file] = 1; order[++n] = file }; next }
  /^DA:/ {
    split($2, parts, ",")
    key = file SUBSEP parts[1]
    if (!(key in hits)) { lines[file] = lines[file] " " parts[1] }
    hits[key] += parts[2]
    next
  }
  END {
    for (i = 1; i <= n; i++) {
      file = order[i]
      print "SF:" file
      count = split(lines[file], nums, " ")
      # Numeric sort of the line numbers (awk has no portable sort).
      for (a = 1; a <= count; a++) for (b = a + 1; b <= count; b++)
        if (nums[b] + 0 < nums[a] + 0) { t = nums[a]; nums[a] = nums[b]; nums[b] = t }
      found = 0; hit = 0
      for (a = 1; a <= count; a++) {
        h = hits[file SUBSEP nums[a]]
        print "DA:" nums[a] "," h
        found++; if (h > 0) hit++
      }
      print "LF:" found
      print "LH:" hit
      print "end_of_record"
    }
  }
' "$@"
