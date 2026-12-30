# frozen_string_literal: true

require 'json'

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # The registry conformance corpus (conformance/registry/README.md). For
    # every case, in name order: build a registry with the pure core's
    # build_registry from the case's parameter types (identity parse) then its
    # steps (a handler that does nothing). When the case's `error` is null the
    # build must succeed; otherwise it must fail with exactly that message.
    ::RSpec.describe 'registry cases conformance' do
      def self.cases_dir
        dir = __dir__
        dir = File.dirname(dir) until File.directory?(File.join(dir, 'conformance', 'registry')) || dir == '/'
        File.join(dir, 'conformance', 'registry', 'cases')
      end

      cases = Dir.glob(File.join(cases_dir, '*.json'))

      def build(kase)
        parameter_types = kase['parameterTypes'].map do |type|
          ParameterTypeDefinition.new(
            name: type['name'], regexp: type['regexp'], parse: ->(*groups) { groups[0] },
            source_file: type['sourceFile'], source_line: type['sourceLine']
          )
        end
        steps = kase['steps'].map do |step|
          StepDefinition.new(
            expression: step['expression'], expression_source_file: step['sourceFile'],
            expression_source_line: step['sourceLine'], handler: ->(*) {}, kind: step['kind']
          )
        end
        # Absent in the cases that are not about comparators (ADR 0023).
        comparators = (kase['comparators'] || []).map do |comparator|
          ComparatorRegistration.new(
            media_type: comparator['mediaType'], compare: ->(*) {},
            source_file: comparator['sourceFile'], source_line: comparator['sourceLine']
          )
        end
        Registries.build_registry(parameter_types: parameter_types, steps: steps, comparators: comparators)
      end

      # Zero cases would pass by defining no example.
      it 'finds the corpus' do
        expect(cases).not_to be_empty
      end

      cases.each do |path|
        it File.basename(path, '.json') do
          kase = JSON.parse(File.read(path, encoding: 'UTF-8'))
          if kase['error'].nil?
            expect(build(kase).steps.map(&:expression)).to eq(kase['steps'].map { |s| s['expression'] })
          else
            expect { build(kase) }.to raise_error(StandardError) { |e| expect(e.message).to eq(kase['error']) }
          end
        end
      end
    end
  end
end
