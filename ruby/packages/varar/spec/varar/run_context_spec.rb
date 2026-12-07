# frozen_string_literal: true

require 'spec_helper'
require 'varar'
require 'varar/registry'

# ADR 0021: what a state factory acquires through `run.use(resource) { ... }`
# is released when the example ends, last first, and the release sees what
# failed the example. Translated from run-context.test.ts.
module Varar
  ::RSpec.describe RunContext do
    before { RegistryGlue.reset_builder }

    let(:contexts) { RegistryGlue.context_factory }

    it 'returns the resource from use, and runs every release block last registered first' do
      log = []
      steps(lambda do |run|
        a = run.use(:a) { |r| log << "release #{r}" }
        b = run.use(:b) { |r| log << "release #{r}" }
        { a: a, b: b }
      end) { nil }

      scope = Object.new
      state = contexts.create_context.call(__FILE__, scope)
      expect(state).to eq({ a: :a, b: :b })
      errors = contexts.release_context.call(__FILE__, state, nil, scope)
      expect(errors).to eq([])
      expect(log).to eq(['release b', 'release a'])
    end

    it 'sets failure before release, and leaves it nil while running' do
      seen = []
      during = :unset
      steps(lambda do |run|
        during = run.failure
        run.use(:page) { |_| seen << run.failure }
        {}
      end) { nil }

      scope = Object.new
      contexts.create_context.call(__FILE__, scope)
      boom = RuntimeError.new('boom')
      contexts.release_context.call(__FILE__, nil, boom, scope)
      expect(during).to be_nil
      expect(seen).to eq([boom])
    end

    it 'runs every release even when one raises, and returns every error' do
      ran = []
      steps(lambda do |run|
        run.use(:door) do |_|
          ran << :door
          raise 'the door jammed'
        end
        run.use(:window) do |_|
          ran << :window
          raise 'the window jammed'
        end
        {}
      end) { nil }

      scope = Object.new
      contexts.create_context.call(__FILE__, scope)
      errors = contexts.release_context.call(__FILE__, nil, nil, scope)
      expect(ran).to eq(%i[window door])
      expect(errors.map(&:message)).to eq(['the window jammed', 'the door jammed'])
    end

    it 'releases what a factory registered before it raised' do
      released = []
      steps(lambda do |run|
        run.use(:door) { |r| released << r }
        raise 'fell down'
      end) { nil }

      scope = Object.new
      expect { contexts.create_context.call(__FILE__, scope) }.to raise_error('fell down')
      contexts.release_context.call(__FILE__, nil, nil, scope)
      expect(released).to eq([:door])
    end

    it "keeps one example's resources apart from another's" do
      released = []
      n = 0
      steps(lambda do |run|
        n += 1
        run.use(n) { |r| released << r }
        {}
      end) { nil }

      first = Object.new
      second = Object.new
      contexts.create_context.call(__FILE__, first)
      contexts.create_context.call(__FILE__, second)
      contexts.release_context.call(__FILE__, nil, nil, second)
      expect(released).to eq([2])
      contexts.release_context.call(__FILE__, nil, nil, first)
      expect(released).to eq([2, 1])
    end

    it 'requires a release block' do
      steps(lambda do |run|
        run.use(:door)
        {}
      end) { nil }
      expect { contexts.create_context.call(__FILE__, Object.new) }.to raise_error(ArgumentError, /block/)
    end

    it 'refuses use after the state was released' do
      kept = nil
      steps(lambda do |run|
        kept = run
        {}
      end) { nil }
      scope = Object.new
      contexts.create_context.call(__FILE__, scope)
      contexts.release_context.call(__FILE__, nil, nil, scope)
      expect { kept.use(:late) { nil } }.to raise_error(/after the example's state was released/)
    end

    it 'keeps a factory that takes no run context working' do
      steps(-> { { count: 0 } }) { nil }
      expect(contexts.create_context.call(__FILE__, Object.new)).to eq({ count: 0 })
    end

    it 'hands the factory the group picked for the run, and nil when none was' do
      seen = []
      steps(lambda do |run|
        seen << run.group
        {}
      end) { nil }
      RegistryGlue.context_factory('browser').create_context.call(__FILE__, Object.new)
      contexts.create_context.call(__FILE__, Object.new)
      expect(seen).to eq(['browser', nil])
    end
  end
end
