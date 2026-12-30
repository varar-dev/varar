# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # An image block is the slot of the step before it, compared by the
    # comparator the project registered for its media type (ADR 0023).
    ::RSpec.describe 'an image block' do
      let(:source) { "# Shapes\n\nIt looks like this:\n\n![square](shapes/square.png \"A square\")\n" }
      let(:answer) { Struct.new(:summary, :actual, :difference) }
      let(:content) { Struct.new(:media_type, :bytes) }

      def run(compare, resolve_image: nil, handler: ->(_state, _image) { 'circle' })
        registry = Registries.build_registry(
          parameter_types: [],
          steps: [StepDefinition.new(expression: 'It looks like this:', expression_source_file: 'shapes.rb',
                                     expression_source_line: 1, handler: handler, kind: 'sensor')],
          comparators: compare ? [ComparatorRegistration.new(media_type: 'image/*', compare: compare)] : []
        )
        execution = Plan.plan(Parse.parse('varar/shapes.md', source), registry, Reference.empty_workspace)
        Execute.collect_examples(execution, create_context: ->(_file, _scope) {},
                                            resolve_image: resolve_image).first.run.call
        nil
      rescue StandardError => e
        e
      end

      it 'is its own block, with the target where it is written' do
        image = Scanner.scan(source).last
        expect([image.kind, image.alt, image.target, image.title]).to eq(['image', 'square', 'shapes/square.png',
                                                                          'A square'])
        expect(source[image.target_span.start_offset...image.target_span.end_offset]).to eq('shapes/square.png')
      end

      it 'hands the comparator the image and what the sensor returned, untouched' do
        seen = nil
        compare = lambda do |expected, returned|
          seen = [expected, returned]
          nil
        end
        expect(run(compare, resolve_image: ->(path) { "/project/#{path}" })).to be_nil
        expect(seen).to eq([ImageReference.new(target: 'shapes/square.png',
                                               path: '/project/varar/shapes/square.png',
                                               media_type: 'image/png', alt: 'square', title: 'A square'),
                            'circle'])
      end

      it 'a mismatch is a cell whose actual side is a file to write' do
        compare = lambda do |_expected, returned|
          answer.new('a circle', content.new('image/png', returned), content.new('image/gif', 'both'))
        end
        error = run(compare)
        expect(error).to be_a(CellMismatchError)
        expect(error.message).to eq('image: expected shapes/square.png but was ' \
                                    '.varar/artifacts/varar/shapes.md/5-actual.png (a circle)')
        expect(Failures.produced_files(error).map { |f| [f.path, f.media_type, f.bytes] }).to eq(
          [['.varar/artifacts/varar/shapes.md/5-actual.png', 'image/png', 'circle'],
           ['.varar/artifacts/varar/shapes.md/5-difference.gif', 'image/gif', 'both']]
        )
        cell = Failures.to_failure(error, 'varar/shapes.md', 3).cells.first
        expect(cell.media_type).to eq('image/png')
        expect(cell.difference).to eq(CellDifference.new(
                                        summary: 'a circle', media_type: 'image/gif',
                                        path: '.varar/artifacts/varar/shapes.md/5-difference.gif'
                                      ))
      end

      it 'fails without a comparator, and with an answer that is no answer' do
        expect(run(nil)).to be_a(ComparatorError)
        expect(run(->(_expected, _returned) { 'different' })).to be_a(ComparatorError)
      end

      it 'requires a return for the slot' do
        expect(run(->(*) {}, handler: ->(_state, _image) {})).to be_a(ReturnShapeError)
      end

      it 'takes a media type or a whole type, in lower case' do
        expect(%w[image/png image/svg+xml image/*].map { |p| Comparators.media_type_pattern?(p) }).to all(be(true))
        expect(%w[png image/ */* Image/PNG].map { |p| Comparators.media_type_pattern?(p) }).to all(be(false))
      end
    end
  end
end
