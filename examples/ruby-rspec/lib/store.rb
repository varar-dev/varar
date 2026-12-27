# frozen_string_literal: true

class Store
  def initialize
    @orders = Set.new
    @used_codes = Set.new
  end

  def order(code)
    return 'rejected' if @used_codes.include?(code)

    @used_codes.add(code)
    @orders.add(code)
    'accepted'
  end

  def cancel(code)
    @orders.delete(code)
  end
end
