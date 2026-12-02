require "varar"

# How far apart the two days are decides the verdict: the same day is high,
# up to two days medium, three days low, and beyond that no match.
verdict = lambda do |paid, posted|
  days = (posted.to_i - paid.to_i).abs
  if days.zero? then "high"
  elsif days <= 2 then "medium"
  elsif days == 3 then "low"
  else "no match"
  end
end

steps(-> { {} }) do
  # A whole-table check that returns records with only the column it computes
  # (#114): the inputs and the "why" column are for people, and are not checked.
  sensor("Each pair below is judged on its days alone:") do |_state, rows|
    rows[1..].map { |row| { "verdict" => verdict.call(row[0] || "", row[1] || "") } }
  end

  # A misspelt key names no column, so it is a shape error rather than a row
  # that silently checks nothing.
  sensor("Each pair below is judged with a typo:") do |_state, rows|
    rows[1..].map { { "verdcit" => "high" } }
  end
end
