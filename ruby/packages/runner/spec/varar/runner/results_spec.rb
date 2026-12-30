# frozen_string_literal: true

require 'spec_helper'
require 'tmpdir'
require 'varar/runner'

module Varar
  module Runner
    ::RSpec.describe Results do
      it 'writes the files a failure produced beside the results (ADR 0023)' do
        span = Core::Offsets.span_from_offsets('![a](a.png)', 5, 10)
        file = Core::FileContent.new(path: '.varar/artifacts/a.md/1-actual.png', media_type: 'image/png',
                                     bytes: "\x89PNG".b)
        error = Core::CellMismatchError.new(
          [Core::CellMismatch.new(label: 'image', span: span,
                                  expected: Core::Side.new(value: nil, text: 'a.png'),
                                  actual: Core::Side.new(value: file, text: file.path))]
        )
        Dir.mktmpdir do |root|
          results = described_class.new
          results.record('a.md', '![a](a.png)', Core::ExampleResult.new(
                                                  name: 'a', status: 'failed', lines: [1],
                                                  **Core::Failures.to_example_failures(error, 'a.md', 1)
                                                ))
          results.produce(error)
          results.flush_all(root)
          expect(File.binread(File.join(root, file.path))).to eq("\x89PNG".b)
          expect(File).to exist(File.join(root, '.varar', 'a.md.json'))
        end
      end
    end
  end
end
