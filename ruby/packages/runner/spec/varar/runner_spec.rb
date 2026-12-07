# frozen_string_literal: true

require 'spec_helper'
require 'json'
require 'tmpdir'
require 'varar/runner'

module Varar
  ::RSpec.describe Runner do
    describe '.glob_to_regex / .match_oath?' do
      it 'matches * within a segment but not across /' do
        expect(described_class.glob_to_regex('*.md').match?('a.md')).to be(true)
        expect(described_class.glob_to_regex('*.md').match?('dir/a.md')).to be(false)
      end

      it 'matches **/ across nested segments (leading)' do
        rx = described_class.glob_to_regex('**/*.steps.rb')
        expect(rx.match?('a.steps.rb')).to be(true)
        expect(rx.match?('steps/a.steps.rb')).to be(true)
        expect(rx.match?('a/b/c.steps.rb')).to be(true)
      end

      it 'honours excludes' do
        root = Dir.pwd
        expect(described_class.match_oath?(File.join(root, 'a.md'), ['*.md'], [], root)).to be(true)
        expect(described_class.match_oath?(File.join(root, 'README.md'), ['*.md'], ['README.md'], root)).to be(false)
      end
    end

    # Parameter types live in one registry for the whole project (conformance
    # bundle 29-shared-parameter-type): a type declared in any step file is
    # usable by name in every other, whatever order the files load in.
    describe '.load_steps — parameter types are shared across step files' do
      uses_airport = <<~RUBY
        require 'varar'
        steps { stimulus('I fly to {airport}') { |_state, dest| { dest: dest } } }
      RUBY
      declares_airport = <<~RUBY
        require 'varar'
        steps { param('airport', '[A-Z]{3}', parse: ->(code) { code.downcase }) }
      RUBY

      it 'resolves a type declared in a file loaded later than the step using it' do
        Dir.mktmpdir do |root|
          # Files load in sorted order: a (the user) before b (the declarer).
          File.write(File.join(root, 'a.steps.rb'), uses_airport)
          File.write(File.join(root, 'b.steps.rb'), declares_airport)
          loaded = described_class.load_steps(['*.steps.rb'], root)
          step = loaded.registry.steps.fetch(0)
          expect(step.expression).to eq('I fly to {airport}')
          # The parse function declared in b runs for the step in a.
          args = step.compiled.match('I fly to OSL')
          expect(args.map { |arg| arg.value(nil) }).to eq(['osl'])
        end
      end

      # Every fixture makes its declaration on line 2.
      declared_once = 'a parameter type is declared once for the whole project'

      it 'rejects the same type name declared in two files, naming both declarations' do
        Dir.mktmpdir do |root|
          a = File.join(root, 'a.steps.rb')
          b = File.join(root, 'b.steps.rb')
          File.write(a, declares_airport)
          File.write(b, declares_airport)
          expect { described_class.load_steps(['*.steps.rb'], root) }
            .to raise_error("duplicate parameter type {airport} at #{a}:2 and #{b}:2: #{declared_once}")
        end
      end

      it 'rejects the same type name declared twice in one file, naming both declarations' do
        Dir.mktmpdir do |root|
          a = File.join(root, 'a.steps.rb')
          File.write(a, <<~RUBY)
            require 'varar'
            steps do
              param('airport', '[A-Z]{3}')
              param('airport', '[a-z]{3}')
            end
          RUBY
          expect { described_class.load_steps(['*.steps.rb'], root) }
            .to raise_error("duplicate parameter type {airport} at #{a}:3 and #{a}:4: #{declared_once}")
        end
      end

      %w[int float word string emph double bigdecimal].each do |builtin|
        it "rejects a type declared under the built-in name #{builtin}" do
          Dir.mktmpdir do |root|
            a = File.join(root, 'a.steps.rb')
            File.write(a, declares_airport.sub('airport', builtin))
            expect { described_class.load_steps(['*.steps.rb'], root) }
              .to raise_error("parameter type {#{builtin}} at #{a}:2 redeclares a built-in parameter type")
          end
        end
      end

      it 'rejects a step naming a type nobody declares, naming the type, the step and its location' do
        Dir.mktmpdir do |root|
          a = File.join(root, 'a.steps.rb')
          File.write(a, uses_airport)
          expect { described_class.load_steps(['*.steps.rb'], root) }.to raise_error(
            "Undefined parameter type {airport} in step \"I fly to {airport}\" at #{a}:2: no step file declares it"
          )
        end
      end
    end

    describe 'dogfood: bundle outcomes match trace.json' do
      def self.corpus_dir
        dir = __dir__
        dir = File.dirname(dir) until File.directory?(File.join(dir, 'conformance', 'bundles')) || dir == '/'
        File.join(dir, 'conformance', 'bundles')
      end

      corpus = corpus_dir

      Dir.children(corpus).sort.each do |bundle|
        bundle_dir = File.join(corpus, bundle)
        trace_json = File.join(bundle_dir, 'golden', 'trace.json')
        steps_rb = Dir.glob(File.join(bundle_dir, '*.steps.rb')).first
        next unless File.exist?(trace_json) && steps_rb

        it "#{bundle} — runner outcomes agree with the trace goldens" do
          loaded = described_class.load_steps(['*.steps.rb'], bundle_dir)
          docs = Dir.glob(File.join(bundle_dir, '*.md')).map do |path|
            Core::Parse.parse(File.basename(path), File.read(path, encoding: 'UTF-8'))
          end
          source = File.read(File.join(bundle_dir, 'example.md'), encoding: 'UTF-8')
          plan = described_class.plan_oath('example.md', source, loaded.registry,
                                           Core::Reference.build_workspace(docs))
          pairs = described_class.examples_with_runs(plan, loaded.create_context, Runner::RecordingReporter.new)

          actual = pairs.map do |example, run|
            outcome = 'pass'
            begin
              run.call
            rescue StandardError
              outcome = 'fail'
            end
            [example.name, outcome]
          end

          trace = JSON.parse(File.read(trace_json, encoding: 'UTF-8'))
          expected = trace['examples'].map { |e| [e['name'], e['outcome']] }
          expect(actual).to eq(expected)
        end
      end
    end
  end
end
