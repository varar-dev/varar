# frozen_string_literal: true

Order = Data.define(:item, :quantity)

class Pharmacy
  def initialize
    @stock = Hash.new(0)
    @refunded = []
  end

  def add_stock(item, count)
    @stock[item] += count
  end

  def stock_of(item)
    @stock[item]
  end

  def place_order(item:, quantity:)
    add_stock(item, -quantity)
    Order.new(item: item, quantity: quantity)
  end

  def return_order(order)
    @refunded << order
  end

  def refunded?(order)
    @refunded.include?(order)
  end
end
