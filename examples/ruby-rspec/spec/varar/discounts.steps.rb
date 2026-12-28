# frozen_string_literal: true

require 'varar'
require_relative '../../lib/store'

steps(-> { { store: Store.new, code: '', outcome: '' } }) do
  stimulus('orders with {word}') do |state, code|
    state.merge(code: code, outcome: state[:store].order(code))
  end

  stimulus('cancels the order') do |state|
    state[:store].cancel(state[:code])
    state
  end

  sensor('the code is {word}.') { |state, _expected| state[:outcome] }
end
