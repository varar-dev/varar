# frozen_string_literal: true

require 'varar'
require_relative '../../lib/pharmacy'

steps(-> { { pharmacy: Pharmacy.new, item: '', order: nil } }) do
  stimulus('pharmacy has {int} boxes of {word} in stock') do |state, count, item|
    state[:pharmacy].add_stock(item, count)
    state.merge(item: item)
  end

  stimulus('orders {int} box') do |state, quantity|
    state.merge(order: state[:pharmacy].place_order(item: state[:item], quantity: quantity))
  end

  stimulus('returns it unopened') do |state|
    state[:pharmacy].return_order(state[:order])
    state
  end

  sensor('gets her money back') do |state|
    raise 'expected a refund' unless state[:pharmacy].refunded?(state[:order])
  end

  sensor('pharmacy has {int} boxes left') { |state, _expected| state[:pharmacy].stock_of(state[:item]) }
end
