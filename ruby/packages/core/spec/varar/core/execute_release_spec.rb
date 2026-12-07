# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # ADR 0021: the core calls release_context once per created state, after the
    # last step, whatever happened, step files last created first. Translated
    # from execute-release.test.ts.
    ::RSpec.describe Execute do
      def step(registry, expression, file, kind = 'stimulus', &handler)
        Registries.add_step(registry, expression: expression, expression_source_file: file,
                                      expression_source_line: 1, kind: kind, handler: handler)
      end

      # Runs the single example in `source`; returns what it raised, or nil.
      def run_one(source, registry, create_context: nil, release_context: nil)
        execution = Plan.plan(Parse.parse('x.md', source), registry, Reference.empty_workspace)
        example = described_class.collect_examples(execution, create_context: create_context,
                                                              release_context: release_context).first
        example.run.call
        nil
      rescue StandardError => e
        e
      end

      # A release_context recording each call, returning the error given for
      # its file (if any).
      def recorder(calls, errors = {})
        lambda do |file, state, failure, _scope|
          calls << [file, state, failure]
          errors.key?(file) ? [errors[file]] : []
        end
      end

      it 'releases each created state of a passing example, last created first, with no failure' do
        r = step(Registries.create_registry, 'a', 'a.rb') { |_s| nil }
        r = step(r, 'b', 'b.rb') { |_s| nil }
        calls = []
        err = run_one("# X\n\na. b.\n", r, create_context: ->(file, _scope) { { file: file } },
                                           release_context: recorder(calls))
        expect(err).to be_nil
        expect(calls).to eq([
                              ['b.rb', { file: 'b.rb' }, nil],
                              ['a.rb', { file: 'a.rb' }, nil]
                            ])
      end

      it 'never creates, so never releases, a step file whose steps did not run' do
        r = step(Registries.create_registry, 'a', 'a.rb') { |_s| raise 'boom' }
        r = step(r, 'b', 'b.rb') { |_s| nil }
        calls = []
        run_one("# X\n\na. b.\n", r, release_context: recorder(calls))
        expect(calls.map(&:first)).to eq(['a.rb'])
      end

      it 'lets release see the failure, and hands it the state the last stimulus returned' do
        r = step(Registries.create_registry, 'replace', 'a.rb') { |_s| { n: 2 } }
        r = step(r, 'fail', 'a.rb') { |_s| raise 'boom' }
        calls = []
        err = run_one("# X\n\nreplace. fail.\n", r, create_context: ->(_f, _s) { { n: 1 } },
                                                    release_context: recorder(calls))
        expect(err.message).to eq('boom')
        expect(calls).to eq([['a.rb', { n: 2 }, err]])
      end

      it 'fails the step whose factory raised, and still releases its step file' do
        r = step(Registries.create_registry, 'a', 'a.rb') { |_s| nil }
        calls = []
        observed = []
        execution = Plan.plan(Parse.parse('x.md', "# X\n\na.\n"), r, Reference.empty_workspace)
        example = described_class.collect_examples(execution, create_context: ->(_f, _s) { raise 'factory failed' },
                                                              release_context: recorder(calls),
                                                              observer: ->(o) { observed << o }).first
        err = begin
          example.run.call
        rescue StandardError => e
          e
        end
        expect(err.message).to eq('factory failed')
        expect(observed.map(&:outcome)).to eq(['fail'])
        expect(calls).to eq([['a.rb', nil, err]])
      end

      it 'releases with no failure when an expected failure happened, since the example passed' do
        r = step(Registries.create_registry, 'fail', 'a.rb') { |_s| raise 'boom' }
        calls = []
        err = run_one("# X\n\nfail.\n\n```error\nboom\n```\n", r, release_context: recorder(calls))
        expect(err).to be_nil
        expect(calls).to eq([['a.rb', {}, nil]])
      end

      it 'fails a passing example with a ReleaseError holding every release error' do
        r = step(Registries.create_registry, 'a', 'a.rb') { |_s| nil }
        r = step(r, 'b', 'b.rb') { |_s| nil }
        a = RuntimeError.new('a jammed')
        b = RuntimeError.new('b jammed')
        err = run_one("# X\n\na. b.\n", r, release_context: recorder([], { 'a.rb' => a, 'b.rb' => b }))
        expect(err).to be_a(ReleaseError)
        expect(Release.read(err)).to eq([b, a])
        expect(err.message).to include('b jammed').and include('a jammed')
      end

      it "carries a release error beside a failed example's own failure, never replacing it" do
        r = step(Registries.create_registry, 'fail', 'a.rb') { |_s| raise 'boom' }
        jam = RuntimeError.new('jammed')
        err = run_one("# X\n\nfail.\n", r, release_context: ->(_f, _st, _fa, _sc) { raise jam })
        expect(err.message).to eq('boom')
        expect(Release.read(err)).to eq([jam])
      end

      it 'passes one scope per example run to both ports' do
        r = step(Registries.create_registry, 'a', 'a.rb') { |_s| nil }
        created = []
        released = []
        execution = Plan.plan(Parse.parse('x.md', "# X\n\n## one\n\na.\n\n## two\n\na.\n"), r,
                              Reference.empty_workspace)
        create = lambda do |_file, scope|
          created << scope
          {}
        end
        release = lambda do |_file, _state, _failure, scope|
          released << scope
          []
        end
        described_class.collect_examples(execution, create_context: create, release_context: release).each do |q|
          q.run.call
        end
        expect(created.length).to eq(2)
        expect(created[0]).not_to equal(created[1])
        expect(released.zip(created)).to all(satisfy { |rel, cre| rel.equal?(cre) })
      end
    end

    ::RSpec.describe Failures do
      it 'reports only release_failures for an example whose steps passed' do
        err = ReleaseError.new([RuntimeError.new('the server did not stop')])
        out = described_class.to_example_failures(err, 'o.md', 24)
        expect(out[:failure]).to be_nil
        expect(out[:release_failures].map { |f| [f.line, f.message] }).to eq([[24, 'the server did not stop']])
      end

      it "reports the example's failure and its release failures, on the first line" do
        err = RuntimeError.new('boom')
        Release.attach(err, [RuntimeError.new('the page did not close')])
        out = described_class.to_example_failures(err, 'o.md', 28)
        expect(out[:failure].message).to eq('boom')
        expect(out[:release_failures].map { |f| [f.line, f.message] }).to eq([[28, 'the page did not close']])
      end
    end
  end
end
