require "varar"

# Nothing in this oath matches these steps: it is all prose.
steps(-> { { total: 0 } }) do
  stimulus("I add {int}") { |state, n| { total: state[:total] + n } }

  sensor("The total is {int}") { |state, _n| state[:total] }

  sensor("I add amount and expect total") do |state, row|
    total = state[:total] + Integer(row["amount"])
    { "amount" => row["amount"], "total" => total.to_s }
  end
end
