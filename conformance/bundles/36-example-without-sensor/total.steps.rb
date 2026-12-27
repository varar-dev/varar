require "varar"

steps(-> { { total: 0 } }) do
  stimulus("I add {int}") do |state, n|
    raise "#{n} is too much" if n >= 1000

    { total: state[:total] + n }
  end

  sensor("The total is {int}") { |state, _n| state[:total] }

  sensor("I add amount and expect total") do |state, row|
    total = state[:total] + Integer(row["amount"])
    { "amount" => row["amount"], "total" => total.to_s }
  end
end
